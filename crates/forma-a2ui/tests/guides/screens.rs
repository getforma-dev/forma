//! The Rust of `docs/agent-ui/screens.md`, word for word, and tests that hold what the guide says of it.

use std::sync::Mutex;

use forma_a2ui::conversation::{Conversations, Setup};
use forma_a2ui::testing::SurfacePage;
use forma_ag_ui::types::Event as RunEvent;
use forma_server::RenderCtx;

use crate::kit::{refused, words, Home, Server, You};

const GUIDE: &str = include_str!("../../../../docs/agent-ui/screens.md");

/// The first block of the guide: the smallest screen.
mod smallest {
    use std::sync::Arc;

    use forma_a2ui::basic::{Column, Text};
    use forma_a2ui::{Catalog, Problem, Surface};

    /// The screen of the classes: a heading, and a line under it.
    fn classes(count: usize, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
        let mut surface = Surface::new("classes", catalogs)?;
        surface
            .add("root", Column::new().children(["title", "hint"]))?
            .add("title", Text::new().text(format!("## {count} classes this term")))?
            .add("hint", Text::new().text("Take a place in one of them."))?;
        Ok(surface)
    }

    /// The screen of the block, for the test below.
    pub(super) fn screen(catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
        classes(3, catalogs)
    }
}

use std::collections::BTreeMap;
use std::sync::Arc;

use forma_a2ui::basic::{
    call, Button, ButtonVariant, Card, CheckBox, Column, List, Row, RowAlign, Slider, Text, TextField, TextVariant,
};
use forma_a2ui::conversation::{Conversation, Entered, Failed, Failure, Options, Screen, Showing, Turn};
use forma_a2ui::typed::{path, Accessibility, Check, Event};
use forma_a2ui::{Catalog, Problem, Surface};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The most people that one person signs up, and the longest name and address.
const MOST: u64 = 4;
const LONGEST: usize = 60;

/// A class, as a query of your database would return it.
struct Class {
    id: u64,
    title: String,
    /// The first evening, as `2027-02-03`.
    starts: String,
    places: u64,
    /// For the whole term, in euros.
    price: u64,
}

/// Who signs up, as the form was sent.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Who {
    name: String,
    mail: String,
    people: u64,
    news: bool,
}

/// What a thread remembers.
#[derive(Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Desk {
    /// Nobody, until the form was sent.
    who: Option<Who>,
    /// The places that were taken here: the number of a class, and how many.
    taken: BTreeMap<u64, u64>,
}

/// The places that are left in a class.
fn left(desk: &Desk, class: &Class) -> u64 {
    class.places.saturating_sub(desk.taken.get(&class.id).copied().unwrap_or_default())
}

/// The school: its classes, which every thread reads.
struct School {
    classes: Vec<Class>,
    /// What `failed` heard, for the tests.
    log: Mutex<Vec<String>>,
}

/// The screen of the classes: a heading, and a row for each class.
fn classes(school: &[Class], desk: &Desk, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let row = |class: &Class| {
        let Class { id, title, starts, price, .. } = class;
        json!({ "id": id, "title": title, "starts": starts, "price": price, "left": left(desk, class) })
    };
    let rows: Vec<Value> = school.iter().map(row).collect();
    // Three texts that are worked out from the row that they stand in.
    let starts = call::FormatDate::new().value(path("starts")).format("E d MMM");
    let price = call::FormatCurrency::new().value(path("price")).currency("EUR");
    let places = call::FormatString::new().value("${left} left");
    // The press brings the number of its row. A screen reader says the title too: "Take a place in Bread at home".
    let take = Event::new("take").context("id", path("id"));
    let named = Accessibility::new().label(call::FormatString::new().value("Take a place in ${title}"));
    let mut surface = Surface::new("classes", catalogs)?;
    surface
        .add("root", Column::new().children(["title", "rows"]))?
        .add("title", Text::new().text(format!("## {} classes this term", rows.len())))?
        .add("rows", List::new().children(path("/classes").each("class").key("id")))?
        .add("class", Row::new().children(["name", "starts", "price", "places", "take"]).align(RowAlign::Center))?
        .add("name", Text::new().text(path("title")).weight(1))?
        .add("starts", Text::new().text(starts))?
        .add("price", Text::new().text(price))?
        .add("places", Text::new().text(places).variant(TextVariant::Caption))?
        .add("take", Button::new().child("take_label").action(take).accessibility(named))?
        .add("take_label", Text::new().text("Take a place"))?
        .data("/classes", json!(rows))?;
    Ok(surface)
}

/// The form: who signs up, where the confirmation goes, and how many come.
fn details(desk: &Desk, entered: &Entered, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    // What the person typed stands in the fields, and before that what was sent the last time.
    let sent = desk.who.clone().unwrap_or(Who { people: 1, ..Who::default() });
    let typed = |name: &str, sent: Value| entered.get("details", name).cloned().unwrap_or(sent);
    // A rule stands under its field. The button has them all, and takes no press while one of them fails.
    let has_name = Check::new(call::Required::new().value(path("/name"))).message("Say who comes.");
    let is_short = Check::new(call::Length::new().value(path("/name")).max(60)).message("At most 60 characters.");
    let has_mail = Check::new(call::Email::new().value(path("/mail"))).message("An address such as ada@example.org.");
    let all = [has_name.clone(), is_short.clone(), has_mail.clone()];
    let save = Button::new().child("save_label").action(Event::new("save")).variant(ButtonVariant::Primary).checks(all);
    let mut surface = Surface::new("details", catalogs)?;
    surface
        .add("root", Card::new().child("fields"))?
        .add("fields", Column::new().children(["title", "about", "name", "mail", "people", "news", "save"]))?
        .add("title", Text::new().text("## Who comes"))?
        .add("about", Text::new().text("We write to you once, when your place is sure.").variant(TextVariant::Caption))?
        .add("name", TextField::new().label("Your name").value(path("/name")).checks([has_name, is_short]))?
        .add("mail", TextField::new().label("E-mail").value(path("/mail")).checks([has_mail]))?
        .add("people", Slider::new().label("How many of you").min(1).max(MOST).steps(MOST - 1).value(path("/people")))?
        .add("news", CheckBox::new().label("Tell me about next term").value(path("/news")))?
        .add("save", save)?
        .add("save_label", Text::new().text("Save"))?
        .data("/name", typed("name", json!(sent.name)))?
        .data("/mail", typed("mail", json!(sent.mail)))?
        .data("/people", typed("people", json!(sent.people)))?
        .data("/news", typed("news", json!(sent.news)))?
        .send_data_model(); // so that each request says what stands in the fields
    Ok(surface)
}

impl Conversation for School {
    type Owner = You;
    type State = Desk;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let form = details(showing.state, showing.entered, showing.catalogs)?;
        let list = classes(&self.classes, showing.state, showing.catalogs)?;
        Ok(Screen::from(form).and(list))
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if turn.pressed("save").is_some() {
            return save(turn).await;
        }
        if let Some(press) = turn.pressed("take") {
            // The number is what the page sent. One that no class has takes nothing.
            let id = press.context.get("id").and_then(Value::as_u64);
            let Some(class) = self.classes.iter().find(|class| Some(class.id) == id) else {
                return Ok(());
            };
            return take(turn, class).await;
        }
        Ok(())
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.log.lock().unwrap().push(failure.to_string());
    }
}

/// Keeps who signs up, if the form is filled in as its rules ask.
async fn save(turn: &mut Turn<'_, School>) -> Result<(), Failed> {
    let name = turn.entered.text("details", "name").trim().to_owned();
    let mail = turn.entered.text("details", "mail").trim().to_owned();
    let people = turn.entered.get("details", "people").and_then(Value::as_u64).unwrap_or_default();
    let news = turn.entered.get("details", "news") == Some(&json!(true));
    // The rules of the form are held by the page. A request can be written by anybody, so they are held here again.
    let is_named = !name.is_empty() && name.chars().count() <= LONGEST;
    let is_reached = mail.contains('@') && mail.chars().count() <= LONGEST;
    if !is_named || !is_reached || !(1..=MOST).contains(&people) {
        turn.refuse("FORM_NOT_FILLED");
        return Ok(());
    }
    turn.state.who = Some(Who { name: name.clone(), mail, people, news });
    turn.show().await?;
    turn.say(format!("Thank you, {name}. Now take a place in a class.")).await
}

/// Takes places in a class, for as many as the form says.
async fn take(turn: &mut Turn<'_, School>, class: &Class) -> Result<(), Failed> {
    let Some(who) = turn.state.who.clone() else {
        turn.refuse("NOT_SIGNED_UP");
        return Ok(());
    };
    // What no rule of a page can know: how many places are left now.
    if who.people > left(&turn.state, class) {
        turn.refuse("CLASS_FULL");
        return Ok(());
    }
    *turn.state.taken.entry(class.id).or_default() += who.people;
    turn.show().await?;
    turn.say(format!("{} of the places in {} are yours.", who.people, class.title)).await
}

/// The label of a surface that has one of its own. Every other surface has the label of the `Setup`.
fn label_of(surface_id: &str) -> Option<String> {
    (surface_id == "details").then(|| "Your details".to_owned())
}

/// What the `Setup` of this application has as its `options`.
fn options() -> Options<'static> {
    Options { label_of: Some(label_of), ..Options::default() }
}

/// A hundred classes that are nobody's, from a rule: the same on every start.
fn school() -> School {
    let crafts =
        ["Bread", "Pottery", "Welding", "Spanish", "Chess", "Sewing", "Singing", "Drawing", "Carpentry", "Yoga"];
    let ways = ["at home", "for two", "from nothing", "in a term", "on Mondays"];
    let classes = (0..100_usize).map(|at| {
        let title = format!("{} {}", crafts[at % 10], ways[at / 10 % 5]);
        let title = if at < 50 { title } else { format!("{title}, part two") };
        let at = at as u64;
        let starts = format!("2027-02-{:02}", 1 + at % 28);
        Class { id: 100 + at, title, starts, places: 6 + at % 7, price: 90 + 5 * (at % 9) }
    });
    School { classes: classes.collect(), log: Mutex::default() }
}

/// The server of the school, with the labels of its two surfaces.
fn start() -> Server<School> {
    let page = crate::kit::page();
    let talk = crate::kit::with_setup(&page, |setup| {
        Conversations::new(school(), Setup { label: "Classes", options: options(), ..setup })
    });
    Server::of(talk.expect("it starts"))
}

/// The A2UI messages that a run sent, in their order: those of a full paint, and those of a change.
fn sent(events: &[RunEvent]) -> Vec<Value> {
    let mut messages = Vec::new();
    for event in events.iter().map(|event| json!(event)) {
        let painted = event["content"]["a2ui_operations"].as_array().cloned().unwrap_or_default();
        let changed = event["patch"].as_array().cloned().unwrap_or_default();
        messages.extend(painted);
        messages.extend(changed.into_iter().map(|operation| operation["value"].clone()));
    }
    messages
}

/// The first HTML of the page for the thread `name`.
async fn document<C: Conversation<Owner = You>>(server: &Server<C>, name: &str) -> String {
    let ctx = server.talk.serve(&You, name, RenderCtx::new()).await;
    crate::kit::page().render(&Home {}, &ctx).expect("the page").into_parts_unchecked().html
}

/// A number as the guide writes it: 9863 is "9,863".
fn written(number: usize) -> String {
    let digits = number.to_string();
    let (head, tail) = digits.split_at(digits.len().saturating_sub(3));
    if head.is_empty() {
        tail.to_owned()
    } else {
        format!("{head},{tail}")
    }
}

/// The smallest screen, as a conversation.
struct Smallest;

impl Conversation for Smallest {
    type Owner = You;
    type State = ();

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        Ok(smallest::screen(showing.catalogs)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        panic!("{failure}");
    }
}

#[tokio::test]
async fn the_smallest_screen_is_a_heading_and_a_line_in_the_order_of_its_root() {
    let server = Server::start(Smallest);
    let html = document(&server, "classes").await;
    // The two signs of Markdown make the heading, and the order is that of the list of `root`.
    let (title, hint) = ("<h2>3 classes this term</h2>", ">Take a place in one of them.<");
    let found = (html.find(title), html.find(hint));
    assert!(matches!(found, (Some(title), Some(hint)) if title < hint), "{html}");
    let tab = server.tab("classes").await;
    assert_eq!(tab.surface("classes").component("root").unwrap()["children"], json!(["title", "hint"]));
}

/// A screen with a mistake in it, until something was said: its root names a child that is not there.
struct Mistaken(Mutex<Vec<String>>);

impl Conversation for Mistaken {
    type Owner = You;
    type State = bool;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let mut surface = Surface::new("classes", showing.catalogs)?;
        surface
            .add("root", Column::new().children(["title", "hint"]))?
            .add("title", Text::new().text("## 3 classes this term"))?;
        if *showing.state {
            surface.add("hint", Text::new().text("Take a place in one of them."))?;
        }
        Ok(surface.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        turn.state = turn.said() == Some("mend it");
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        self.0.lock().unwrap().push(failure.to_string());
    }
}

#[tokio::test]
async fn a_mistake_is_refused_at_its_line_or_with_the_whole_and_no_page_gets_a_screen_with_one() {
    let server = Server::start(Mistaken(Mutex::default()));
    let said = |problems: Vec<Problem>| problems.iter().map(ToString::to_string).collect::<Vec<_>>();
    let mut surface = Surface::new("classes", server.talk.catalogs()).unwrap();
    surface.add("root", Column::new().children(["title", "hint"])).unwrap();
    surface.add("title", Text::new().text("One")).unwrap();
    // At the line that makes it: an id a second time, and one that is no name.
    assert_eq!(said(surface.add("title", Text::new().text("Two")).unwrap_err()), ["Component 'title' is there twice."]);
    assert!(surface.add("no name", Text::new().text("Two")).is_err());
    // With the whole: a child that never came, and a component that nothing names.
    let dangling =
        "Dangling reference: component 'root' references non-existent component 'hint' in field 'children[1]'.";
    assert_eq!(said(surface.paint().unwrap_err()), [dangling]);
    surface.add("hint", Text::new().text("Two")).unwrap().add("more", Text::new().text("Three")).unwrap();
    assert_eq!(said(surface.paint().unwrap_err()), ["Component 'more' is not reachable from 'root'."]);
    for sentence in [dangling, "Component 'more' is not reachable from 'root'.", "Component 'title' is there twice."] {
        assert!(GUIDE.contains(sentence), "the guide quotes: {sentence}");
    }
    // The quickstart has the reader add a component, and says the same of one that no list names.
    let quickstart = include_str!("../../../../docs/agent-ui/quickstart.md").split_whitespace().collect::<Vec<_>>();
    let says = "A component that no list names is a mistake, and the server then draws nothing of the screen.";
    assert!(quickstart.join(" ").contains(says), "the quickstart: {says}");

    // In a conversation: the page leaves without the surface, and the log says which line to look at.
    let html = document(&server, "classes").await;
    assert!(!html.contains("a2ui-surface") && html.contains("data-forma-thread="), "{html}");
    let log = std::mem::take(&mut *server.talk.app().0.lock().unwrap());
    assert!(matches!(&log[..], [one] if one.starts_with("NOT_DRAWN") && one.ends_with(dangling)), "{log:?}");
    assert!(GUIDE.contains("`NOT_DRAWN`"));
    // A request is answered with an error and with nothing of the screen, and the log hears it again.
    let mut tab = server.tab("classes").await;
    server.talk.app().0.lock().unwrap().clear();
    let events = tab.run(tab.saying("not yet")).await.unwrap();
    assert_eq!(json!(events.last())["code"], "REPLY_FAILED");
    assert_eq!(tab.surface_ids().count(), 0);
    let log = std::mem::take(&mut *server.talk.app().0.lock().unwrap());
    assert!(matches!(&log[..], [one] if one.starts_with("REPLY_FAILED") && one.ends_with(dangling)), "{log:?}");
    assert!(GUIDE.contains("`REPLY_FAILED`"));
    // Mended, it is there.
    tab.run(tab.saying("mend it")).await.unwrap();
    assert_eq!(tab.surface_ids().collect::<Vec<_>>(), ["classes"]);
}

#[tokio::test]
async fn the_first_html_has_both_surfaces_under_their_labels_and_what_only_a_page_works_out_is_empty() {
    let server = start();
    let html = document(&server, "desk").await;
    // The form first, as the screen names it, each in a frame with its own label.
    let frames = (
        html.find(r#"data-a2ui-surface="details" aria-label="Your details""#),
        html.find(r#"data-a2ui-surface="classes" aria-label="Classes""#),
    );
    assert!(matches!(frames, (Some(form), Some(list)) if form < list), "{frames:?}");
    assert!(html.contains("<h2>Who comes</h2>") && html.contains("<h2>100 classes this term</h2>"));
    assert_eq!(html.matches(r#"data-a2ui-id="class""#).count(), 100, "a row for each class");
    // `formatString` is worked out on the server too. A date and an amount wait for the page.
    assert!(html.contains("<!--f:t0-->6 left<!--/f:t0-->"), "{html}");
    for late in ["starts", "price"] {
        let empty = format!(r#"data-a2ui-id="{late}" data-variant="body"><!--f:t0--><!--/f:t0-->"#);
        assert_eq!(html.matches(&empty).count(), 100, "{late}");
    }
    assert!(html.contains(r#"aria-label="Take a place in Bread at home""#));
    // The button of the form takes no press while a rule fails, and says which.
    let save = html.split(r#"data-a2ui-id="save""#).nth(1).unwrap_or_default();
    assert!(save.starts_with(r#" data-variant="primary" aria-disabled="true""#), "{save}");
    assert!(save.contains("<!--f:t1-->Say who comes.<!--/f:t1-->"));
    assert!(!html.split(r#"data-a2ui-id="take""#).nth(1).unwrap_or_default().starts_with(r#" aria-disabled"#));
}

#[tokio::test]
async fn the_picture_of_the_form_is_the_empty_one_with_why_its_button_waits_and_the_hints_that_the_page_adds() {
    let html = document(&start(), "desk").await;
    let form = html.split("data-a2ui-surface=\"details\"").nth(1).expect("the form");
    let (form, block) = form.split_once("<script type=\"application/json\">").expect("the block");
    // The label is an attribute of the frame and the first line in it.
    let form = form.split_once('>').expect("the frame").1;
    let picture = GUIDE.split("\n```text\n").nth(1).and_then(|rest| rest.split("\n```\n").next()).expect("the picture");
    assert!(picture.starts_with("Your details\n"), "{picture}");
    // The sentence under a field is the page's to show, by the rule that the block brings. All the rest is in the HTML.
    let mut drawn = picture.to_owned();
    for hint in ["Say who comes.", "An address such as ada@example.org."] {
        assert!(drawn.contains(&format!("]\n{hint}\n")) && block.contains(hint), "{hint}");
        drawn = drawn.replacen(&format!("]\n{hint}\n"), "]\n", 1);
    }
    let drawn = drawn.replace(|sign: char| "[]●─┌╌┐╎└┘".contains(sign), " ");
    assert_eq!(drawn.split_whitespace().collect::<Vec<_>>().join(" "), words(form));
    // A hint and no fault: nothing is marked as wrong before a person was in the form.
    assert!(!form.contains("aria-invalid=\"true\""), "{form}");
}

/// The components of the guide's table, each with the settings that it names there. What a component needs and the
/// table leaves out does not compile here, and neither does a setting of another kind.
fn each_of_the_table(catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    use forma_a2ui::basic::{
        AudioPlayer, ChoicePicker, ChoicePickerOptions, DateTimeInput, Divider, Icon, IconNameChoice, Image, Modal,
        Tabs, TabsTabs, Video,
    };
    let picture = "https://app.example/a.png";
    let option = ChoicePickerOptions::new().label("One").value("one");
    let mut surface = Surface::new("all", catalogs)?;
    let parts = ["card", "line", "row", "tabs", "modal", "button", "name", "news", "way", "many", "day"];
    surface
        .add("root", Column::new().children(parts))?
        .add("card", Card::new().child("words"))?
        .add("words", Text::new().text("One").variant(TextVariant::Caption))?
        .add("line", Divider::new())?
        .add("row", Row::new().children(["image", "sign", "film", "sound", "list"]).align(RowAlign::Center))?
        .add("image", Image::new().url(picture).description("A picture"))?
        .add("sign", Icon::new().name(IconNameChoice::Star))?
        .add("film", Video::new().url("https://app.example/a.mp4"))?
        .add("sound", AudioPlayer::new().url("https://app.example/a.mp3"))?
        .add("list", List::new().children(path("/rows").each("each")))?
        .add("each", Text::new().text(path("name")))?
        .add("tabs", Tabs::new().tabs([TabsTabs::new().title("One").child("tab")]))?
        .add("tab", Text::new().text("One"))?
        .add("modal", Modal::new().trigger("open").content("inside"))?
        .add("open", Text::new().text("Open"))?
        .add("inside", Text::new().text("Inside"))?
        .add("button", Button::new().child("press").action(Event::new("go")).variant(ButtonVariant::Primary))?
        .add("press", Text::new().text("Go"))?
        .add("name", TextField::new().label("Name").value(path("/name")))?
        .add("news", CheckBox::new().label("News").value(path("/news")))?
        .add("way", ChoicePicker::new().label("Way").options([option]).value(path("/way")))?
        .add("many", Slider::new().label("Many").max(4).value(path("/many")))?
        .add("day", DateTimeInput::new().label("Day").value(path("/day")).enable_date(true))?
        .data("", json!({ "rows": [{ "name": "a" }], "name": "", "news": false, "way": [], "many": 1, "day": "" }))?;
    Ok(surface)
}

#[test]
fn the_table_of_the_components_has_every_one_of_the_catalog_with_settings_that_build_it() {
    let catalog = Catalog::from_json(&serde_json::from_str(forma_a2ui::basic::CATALOG).unwrap()).unwrap();
    let surface = each_of_the_table(&[Arc::new(catalog)]).unwrap();
    surface.paint().unwrap();
    let source = include_str!("screens.rs");
    let table = GUIDE.split("\n## The components\n").nth(1).and_then(|rest| rest.split("\nEach also takes").next());
    let rows: Vec<Vec<&str>> =
        table.expect("the table").lines().skip(3).map(|row| row.split('|').map(str::trim).collect()).collect();
    let rows: Vec<_> = rows.into_iter().filter(|cells| cells.len() > 3 && cells[2].starts_with('`')).collect();
    let document: Value = serde_json::from_str(forma_a2ui::basic::CATALOG).unwrap();
    let mut wanted: Vec<&str> = document["components"].as_object().unwrap().keys().map(String::as_str).collect();
    let mut named: Vec<&str> =
        rows.iter().flat_map(|cells| cells[2].split(", ")).map(|name| name.trim_matches('`')).collect();
    wanted.sort_unstable();
    named.sort_unstable();
    assert_eq!(named, wanted);
    // A setting that the table writes out as a call is one that stands above, where it compiled.
    let calls = rows.iter().flat_map(|cells| cells[3].split('`')).filter(|part| part.ends_with(')'));
    let calls: Vec<&str> = calls.collect();
    assert_eq!(calls.len(), 3, "{calls:?}");
    for call in calls {
        assert!(source.contains(&format!(".{call}")), "{call}");
    }
    // `Divider` has nothing to set, and the row says so.
    assert!(rows.iter().any(|cells| cells[2] == "`Card`, `Divider`" && cells[3] == "`child`; nothing"));
}

#[test]
fn one_may_be_chosen_unless_the_builder_says_several() {
    use forma_a2ui::basic::{ChoicePicker, ChoicePickerOptions, ChoicePickerVariant};
    assert!(GUIDE.contains(
        "One may be chosen, and several with `variant(ChoicePickerVariant::MultipleSelection)`. Its `options`"
    ));
    let catalog = Catalog::from_json(&serde_json::from_str(forma_a2ui::basic::CATALOG).unwrap()).unwrap();
    let mut surface = Surface::new("way", &[Arc::new(catalog)]).unwrap();
    let option = ChoicePickerOptions::new().label("One").value("one");
    let picker = ChoicePicker::new().label("Way").options([option]).value(path("/way"));
    surface.add("root", picker.variant(ChoicePickerVariant::MultipleSelection)).unwrap();
    surface.data("/way", json!([])).unwrap();
    let painted = surface.paint().unwrap();
    assert!(json!(painted).to_string().contains(r#""variant":"multipleSelection""#), "{painted:?}");
    // And nothing set is one, by the catalog itself.
    let document: Value = serde_json::from_str(forma_a2ui::basic::CATALOG).unwrap();
    let choices: Vec<&Value> = document["components"]["ChoicePicker"]["allOf"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|part| part["properties"].get("variant"))
        .collect();
    assert_eq!(choices.len(), 1);
    assert_eq!(choices[0]["default"], "mutuallyExclusive");
}

/// The details of a person, as they type them.
fn fill(tab: &mut SurfacePage, name: &str, mail: &str, people: u64) {
    tab.write("details", "/name", name);
    tab.write("details", "/mail", mail);
    tab.write("details", "/people", people);
}

/// The request of a press on the button of the row `at`.
fn taking(tab: &SurfacePage, at: usize) -> forma_ag_ui::types::RunAgentInput {
    tab.raising("classes", "take", "action", &format!("/classes/{at}"))
}

#[tokio::test]
async fn a_press_sends_each_surface_what_changed_of_it_and_nothing_of_one_that_did_not_change() {
    let server = start();
    let mut tab = server.tab("desk").await;
    // What each of the two is with all of its data, which a page gets that does not have it.
    let whole = |state: Value| {
        let (desk, app) = (Desk::deserialize(state).unwrap(), server.talk.app());
        let form = details(&desk, &Entered::default(), server.talk.catalogs()).unwrap();
        let list = classes(&app.classes, &desk, server.talk.catalogs()).unwrap();
        [form, list].map(|surface| json!(surface.paint().unwrap()).to_string().len())
    };
    fill(&mut tab, "Ada", "ada@example.org", 2);
    let events = tab.run(tab.pressing("details", "save")).await.unwrap();
    assert_eq!(tab.last_words(), "Thank you, Ada. Now take a place in a class.");
    // What Ada typed is on her page already, and nothing changed in the list. The thread has it from here on.
    assert_eq!(sent(&events), [Value::Null; 0]);
    let [form, list] = whole(server.state("desk").await);

    let left = tab.surface("classes").data()["classes"][41]["left"].as_u64().unwrap();
    let events = tab.run(taking(&tab, 41)).await.unwrap();
    assert_eq!(tab.last_words(), "2 of the places in Pottery on Mondays are yours.");
    // Of the hundred rows one number goes over the line, and of the form nothing.
    let row = json!({ "surfaceId": "classes", "path": "/classes/41/left", "value": left - 2 });
    let change = json!({ "version": "1.0", "updateDataModel": row });
    assert_eq!(sent(&events), std::slice::from_ref(&change));
    assert_eq!(tab.surface("classes").data()["classes"][41]["left"], left - 2);

    // What she types now stands beside the next press. The thread does not have it yet, and a page that gets the form
    // from there has to show it.
    tab.write("details", "/mail", "ada@example.net");
    let events = tab.run(taking(&tab, 41)).await.unwrap();
    let (typed, listed): (Vec<Value>, Vec<Value>) =
        sent(&events).into_iter().partition(|message| message["updateDataModel"]["surfaceId"] == "details");
    assert_eq!(listed.len(), 1);
    let values: Vec<&Value> = typed.iter().map(|message| &message["updateDataModel"]["value"]).collect();
    assert_eq!(json!(values), json!(["ada@example.net"]));
    let typed: usize = typed.iter().map(|message| message.to_string().len()).sum();
    // Once, and never again.
    let again = tab.run(taking(&tab, 41)).await.unwrap();
    assert_eq!(sent(&again).len(), 1, "{again:?}");
    // The guide has the message and the four sizes.
    let change = change.to_string();
    assert!(GUIDE.contains(&change), "{change}");
    for (what, bytes) in
        [("the message", change.len()), ("what was typed", typed), ("the list", list), ("the form", form)]
    {
        assert!(GUIDE.contains(&format!("{} bytes", written(bytes))), "{what} has {bytes} bytes");
    }
    // A page that lacks the last run gets both of them whole, as the guide says too.
    let mut other = server.tab("desk").await;
    other.reload().await.unwrap();
    let events = other.run(taking(&other, 41)).await.unwrap();
    let sizes: Vec<usize> = sent(&events).iter().map(|message| message.to_string().len()).collect();
    assert_eq!(sizes, whole(server.state("desk").await));
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}

#[tokio::test]
async fn what_the_fields_bring_is_held_again_by_the_server_and_what_was_typed_stays_in_them() {
    let server = start();
    let mut tab = server.tab("desk").await;
    let long = "x".repeat(LONGEST + 1);
    // Each of these is a request that no page of ours sends: its button takes no press while a rule fails.
    for (name, mail, people) in [
        ("", "ada@example.org", 2),
        (long.as_str(), "ada@example.org", 2),
        ("Ada", "ada", 2),
        ("Ada", "ada@example.org", 9),
        ("Ada", "ada@example.org", 0),
    ] {
        fill(&mut tab, "Ada", "ada@example.org", 2);
        let press = tab.pressing("details", "save");
        fill(&mut tab, name, mail, people);
        let events = tab.run(press).await.unwrap();
        assert_eq!(refused(&events), ["FORM_NOT_FILLED"], "{name:?} {mail:?} {people}");
        assert_eq!(server.state("desk").await["who"], Value::Null);
        // Nothing of what the person typed is taken from them.
        let data = tab.surface("details").data();
        assert_eq!(
            (data["name"].as_str(), data["mail"].as_str(), data["people"].as_u64()),
            (Some(name), Some(mail), Some(people))
        );
    }
    // A text, a number and a yes: what the four fields bring.
    fill(&mut tab, "  Ada ", "ada@example.org", 3);
    tab.write("details", "/news", true);
    tab.run(tab.pressing("details", "save")).await.unwrap();
    let who = json!({ "name": "Ada", "mail": "ada@example.org", "people": 3, "news": true });
    assert_eq!(server.state("desk").await["who"], who);
    // A page that is loaded later has no request to read: its form shows what was sent the last time.
    let html = document(&server, "desk").await;
    assert!(html.contains(r#"value="Ada""#) && html.contains(r#"value="ada@example.org""#), "{html}");
    // Every code with which the agent refuses has its sentence in the guide.
    let codes: Vec<&str> =
        include_str!("screens.rs").split("turn.refuse(\"").skip(1).filter_map(|rest| rest.split('"').next()).collect();
    assert_eq!(codes[..3], ["FORM_NOT_FILLED", "NOT_SIGNED_UP", "CLASS_FULL"]);
    for code in &codes[..3] {
        assert!(GUIDE.contains(&format!("{code}: '")), "the guide gives {code} its sentence");
    }
}

#[tokio::test]
async fn a_place_is_taken_by_who_signed_up_in_a_class_that_is_there_and_has_room() {
    let server = start();
    let mut tab = server.tab("desk").await;
    // Before the form was sent.
    let events = tab.run(taking(&tab, 41)).await.unwrap();
    assert_eq!(refused(&events), ["NOT_SIGNED_UP"]);
    fill(&mut tab, "Ada", "ada@example.org", 4);
    tab.run(tab.pressing("details", "save")).await.unwrap();
    // The number of a class is what the page sent. One that no class has takes nothing, and is no refusal.
    tab.write("classes", "/classes/41/id", 7);
    let events = tab.run(taking(&tab, 41)).await.unwrap();
    assert!(refused(&events).is_empty());
    assert_eq!(server.state("desk").await["taken"], json!({}));
    // Twelve places, four at a time: the fourth press finds none.
    let mut tab = server.tab("desk").await;
    assert_eq!(
        tab.surface("classes").data()["classes"][41],
        json!({ "id": 141, "title": "Pottery on Mondays", "starts": "2027-02-14", "price": 115, "left": 12 })
    );
    for left in [8, 4, 0] {
        tab.run(taking(&tab, 41)).await.unwrap();
        assert_eq!(tab.surface("classes").data()["classes"][41]["left"], left);
    }
    let events = tab.run(taking(&tab, 41)).await.unwrap();
    assert_eq!(refused(&events), ["CLASS_FULL"]);
    assert_eq!(server.state("desk").await["taken"], json!({ "141": 12 }));
    assert!(server.talk.app().log.lock().unwrap().is_empty());
}
