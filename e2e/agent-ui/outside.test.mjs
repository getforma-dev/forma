// An application outside of this repository that lets a model draw a table: it has the crate and the two packages as they
// are packed, and nothing by a path into the repository (FORMA-635). Its model gives an answer that was recorded, the
// one in the README of the crate.
import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, pack, run, targetDir } from './starter.mjs';

const README = readFileSync(join(ROOT, 'crates/forma-a2ui/README.md'), 'utf8').split('### A sentence and a table: two catalogs on one screen\n')[1].split('\n### ')[0];
const [, ANSWER] = /```json\n([^]*?)```/.exec(README);

const MAIN = `
use std::{fs, future::Future, path::Path, pin::pin, sync::Arc, task::{Context, Poll, Waker}};

use forma_a2ui::agent::{Drawing, Message, ModelKit, Recorded, Reply, ToolCall, Usage};
use forma_a2ui::dataset::{Column, Dataset, Order};
use forma_a2ui::ssr::{render, Page, Views};
use forma_a2ui::{basic, data, Catalog, Surface, ValidationConfig, Validator};
use serde_json::{json, Value};

/// The compiled views of a package, as its archive has them.
fn views(catalog: &Arc<Catalog>, package: &str) -> Views {
    let folder = Path::new("packages").join(package).join("dist");
    let list: Value = serde_json::from_str(&fs::read_to_string(folder.join("views.json")).unwrap()).unwrap();
    let files = list["views"].as_object().unwrap().iter();
    let files = files.map(|(name, file)| (name.clone(), fs::read(folder.join(file.as_str().unwrap())).unwrap()));
    Views::new(Arc::clone(catalog), &list["server"], files.collect()).unwrap()
}

fn main() {
    let read = |document| serde_json::from_str(document).unwrap();
    let kit = ModelKit::new(&read(basic::CATALOG), basic::INSTRUCTIONS).unwrap();
    let kit = kit.with_catalog(&read(data::CATALOG), data::INSTRUCTIONS).unwrap();
    let records = [
        json!({ "depot": "Harbour", "parcels": 9870 }),
        json!({ "depot": "Northgate", "parcels": 12840 }),
    ];
    let columns = [Column::text("depot", "Depot"), Column::number("parcels", "Parcels")];
    let table = Dataset::from_records(columns, &records).unwrap().sorted_by("parcels", Order::Descending).unwrap();
    let drawing = Drawing::new("main", vec![Message::User("How did the depots do?".to_owned())]);
    let drawing = drawing.with_dataset("depots", "Parcels delivered by each depot in week 50", &table);

    let call = ToolCall { name: "draw_surface".to_owned(), arguments: fs::read_to_string("answer.json").unwrap() };
    let model = Recorded::new([Reply { calls: vec![call], cut_off: false, usage: Usage::new(None, None) }]);
    let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let mut attempts = Vec::new();
    // What was recorded is there at once, so nothing has to wait.
    let messages = match pin!(kit.draw(&model, &mut page, &drawing, &mut attempts)).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(messages) => messages.unwrap(),
        Poll::Pending => panic!("a recording waits for nobody"),
    };
    let surface = Surface::from_messages(&messages, kit.catalogs()).unwrap();
    let views = [views(&kit.catalogs()[0], "a2ui"), views(&kit.catalogs()[1], "a2ui-data")];
    let page = Page { locale: "en".to_owned(), time_zone: None, media_origins: Vec::new(), label: "Assistant".to_owned(), address: None };
    println!("{}", render(&surface, &views, &page).unwrap().as_str());
}
`;

test('an application outside of the repository, with the packed crate and packages, draws the table that a model asked for', { timeout: 900_000 }, () => {
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'forma-outside-')));
  try {
    assert(!outside.startsWith(realpathSync(ROOT)));
    const { archives, crates } = pack(join(outside, 'archives'), ['a2ui', 'a2ui-data']);
    const app = join(outside, 'depots');
    for (const archive of archives) {
      const into = join(app, 'packages', /getforma-(.*)-\d/.exec(archive)[1]);
      mkdirSync(into, { recursive: true });
      run('tar', ['-xzf', archive, '-C', into, '--strip-components=1'], app);
    }
    // The crate has all three by itself. The notices of the standard come with the first release (FORMA-537).
    for (const file of ['src/data/catalog.json', 'src/data/instructions.md', 'examples/builders/data.rs']) assert(existsSync(join(crates['forma-a2ui'], file)), file);
    mkdirSync(join(app, 'src'));
    mkdirSync(join(app, '.cargo'));
    writeFileSync(join(app, 'src/main.rs'), MAIN);
    writeFileSync(join(app, 'answer.json'), ANSWER);
    writeFileSync(join(app, 'Cargo.toml'), '[package]\nname = "depots"\nversion = "0.0.0"\nedition = "2021"\npublish = false\n\n[dependencies]\nforma-a2ui = { version = "=0.1.0", features = ["agent", "basic", "data", "ssr"] }\nserde_json = "1"\n');
    // In place of a registry, as the starter's test does it.
    appendFileSync(join(app, '.cargo/config.toml'), `[patch.crates-io]\n${Object.entries(crates).map(([crate, path]) => `${crate} = { path = ${JSON.stringify(path)} }`).join('\n')}\n`);
    copyFileSync(join(ROOT, 'examples/agent-ui/Cargo.lock'), join(app, 'Cargo.lock'));
    const html = run('cargo', ['run', '--quiet'], app, { CARGO_TARGET_DIR: targetDir() });
    const text = html.replace(/<template[^]*?<\/template>/g, '').replace(/<!--[^]*?-->/g, '').replace(/<[^>]*>/g, '|').replace(/\u200b/g, '').replace(/\|[|\s]*/g, '|');
    // The sentence of the model, its table, and the application's numbers in the application's order.
    assert.match(text, /\|These are the depots, the busiest first\.\|Parcels by depot\|Depot\|Parcels\|Northgate\|12840\|Harbour\|9870\|/, text);
    assert.match(html, /<table[^]*<th[^>]*aria-sort="descending"/);
    assert.match(html, /"@catalogId":"https:\/\/getforma\.dev\/a2ui\/catalogs\/data\/v1\/catalog\.json"/);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});
