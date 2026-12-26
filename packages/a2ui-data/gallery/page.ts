// The gallery of the catalog "Forma Data": every state of its components, on a page as an application has one.
//   ?page=Table          one page of gallery.json, or all of them without it
//   ?theme=dark|light    the colour scheme of the surfaces, or the browser's without it
//   ?dir=rtl             the whole page from right to left
//   ?text=200            the text of the page at 200 %
//   ?lang=de|tr|ar        numbers, days and the catalog's own words in that language
import { MessageProcessor, renderSurfaces, type ComponentImplementation } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';
import { createDataCatalog, dataCatalog, type Words } from '../src/index.js';

interface Entry { readonly id: string; readonly page: string; readonly name: string; readonly direction?: 'rtl'; readonly messages: readonly object[] }

const WORDS: Readonly<Record<string, Words>> = {
  de: { lang: 'de', none: 'Keine Zeilen.', count: '{shown} von {total} Zeilen', more: 'Mehr Zeilen zeigen', empty: 'kein Wert', sortable: 'Ein Druck auf eine Überschrift sortiert danach.', up: '{amount} mehr', down: '{amount} weniger', same: 'unverändert', points: '{amount} Punkte', since: '{change} als {period} ({previous})', before: '{change} als {previous}' },
  // The period stands first here, so what direction it has must not become that of the sentence.
  tr: { lang: 'tr', none: 'Satır yok.', count: '{total} satırdan {shown} tanesi', more: 'Daha fazla satır göster', empty: 'değer yok', sortable: 'Sütun başlığına basınca ona göre sıralanır.', up: '{amount} artış', down: '{amount} düşüş', same: 'değişiklik yok', points: '{amount} puan', since: '{period} göre {change} ({previous})', before: '{previous} göre {change}' },
  ar: { lang: 'ar', none: 'لا توجد صفوف.', count: '{shown} من {total} صفوف', more: 'عرض المزيد', empty: 'لا قيمة', sortable: 'اضغط على عنوان عمود للترتيب حسبه.', up: 'ارتفاع {amount}', down: 'انخفاض {amount}', same: 'دون تغيير', points: '{amount} نقطة', since: '{change} منذ {period} ({previous})', before: '{change} من {previous}' },
};

const settings = new URLSearchParams(location.search);
const lang = settings.get('lang') ?? '';
const words = WORDS[lang.split('-')[0]!];
const { entries } = await (await fetch('/gallery.json')).json() as { entries: Entry[] };
const theme = settings.get('theme');
if (theme !== null) document.documentElement.classList.add(`a2ui-${theme}`);
if (settings.get('dir') === 'rtl') document.documentElement.dir = 'rtl';
if (settings.has('text')) document.documentElement.style.fontSize = `${Number(settings.get('text'))}%`;

const main = document.body.appendChild(document.createElement('main'));
for (const { id, name, direction, messages } of entries.filter(({ page }) => !settings.has('page') || page === settings.get('page'))) {
  const section = main.appendChild(document.createElement('section'));
  section.id = id;
  section.appendChild(document.createElement('h2')).textContent = name;
  const place = section.appendChild(document.createElement('div'));
  if (direction) place.dir = direction;
  // A processor for each entry, as each page of an application has its own. What a press sends is shown under the surface.
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog, words ? createDataCatalog({ words }) : dataCatalog], locale: lang || 'en-US', timeZone: 'UTC' });
  const sent = section.appendChild(document.createElement('pre'));
  processor.onAction(({ name: event, context }) => { sent.textContent = `${event} ${JSON.stringify(context)}`; });
  // An entry that the page refuses is a mistake in gallery.json, and a test that opens the gallery fails for it.
  processor.onReport(({ level, code, message }) => { if (level !== 'warning') console.error(`${id}: ${code} ${message}`); });
  renderSurfaces(processor, place);
  processor.processMessages(messages);
}
document.documentElement.dataset.ready = '';
