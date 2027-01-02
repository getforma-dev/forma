// What a person uses to fill in a form, and what a form shows beside it. Each component is the smallest one that needs
// what the renderer does for it: two-way binding, checks, children in rows, media, and values of every type.
import {
  boolean, bound, child, children, choice, defineCatalog, defineComponent, inPage, integer, keyIn, listOf, media, missing, number, object, optional, rows, string, when,
} from '@getforma/a2ui/define';

const Entry = defineComponent({
  description: 'A line of text that a person can change.',
  checks: true,
  props: {
    label: [bound(string), 'What to enter.'],
    value: [bound(string), 'What was entered. Bind it: typing writes it.'],
    secret: [optional(boolean), 'Hides what is typed.'],
  },
  derive: { type: when('secret', { true: 'password', false: 'text' }), length: inPage(0) },
});

const Question = defineComponent({
  description: 'A question with one line for its answer.',
  checks: true,
  props: {
    question: [bound(string), 'What is asked.'],
    answer: [optional(bound(string)), 'What was answered. Bind it: typing writes it.'],
  },
  derive: { needs: inPage(missing('answer')) },
});

const Amount = defineComponent({
  description: 'A number that a person can change.',
  props: {
    label: [bound(string), 'What to enter.'],
    value: [bound(number), 'What was entered. Bind it: typing writes it.'],
  },
  derive: { given: inPage(false) },
});

const Level = defineComponent({
  description: 'A number that a person picks on a scale.',
  props: {
    label: [bound(string), 'What to pick.'],
    value: [bound(number), 'What was picked. Bind it: moving the slider writes it.'],
    min: [optional(number, 0), 'Where the scale starts.'],
    max: [optional(number, 100), 'Where it ends.'],
    steps: [optional(integer), 'How many steps it has. Without it, any number can be picked.'],
  },
  derive: { step: inPage('any') },
});

const Reference = defineComponent({
  description: 'Where something was read. What is typed is put in order before it is written.',
  props: {
    name: [bound(string), 'What was read. Bind it: typing writes it, without the blanks around it.'],
    link: [optional(bound(media)), 'Where it is. Bind it: typing writes it.'],
    named: [optional(bound(boolean)), 'Whether there is a name. Bind it: typing writes it.'],
    copy: [optional(bound(string)), 'The name once more. Bind it: typing writes it.'],
  },
});

const Player = defineComponent({
  description: 'A film and a sound.',
  props: {
    film: [bound(media), 'Where the film is.'],
    still: [optional(bound(media)), 'A picture to show before it starts.'],
    sound: [bound(media), 'Where the sound is.'],
    skipped: [optional(boolean), 'Whether the Tab key passes them by.'],
  },
  derive: { stop: when('skipped', { true: -1, false: 0 }) },
});

const Sections = defineComponent({
  description: 'Parts of a form, one shown at a time.',
  props: {
    sections: [rows('@index', { title: [bound(string), 'What the part is called.'], child: [child, 'What is in it.'] }), 'The parts, in order.'],
  },
  state: { open: '0' },
  derive: { 'sections.selected': keyIn('open') },
});

const Panels = defineComponent({
  description: 'Parts of a form, one below the other.',
  props: {
    panels: [rows('id', {
      id: [string, 'A short, stable name for the part.'],
      title: [bound(string), 'What the part is called.'],
      body: [child, 'What is in it.'],
      notes: [optional(children), 'What stands under it.'],
    }), 'The parts, in order.'],
    footer: [optional(listOf(child)), 'What stands under all of them.'],
  },
});

const Popup = defineComponent({
  description: 'A part of a form that opens over the others.',
  props: {
    title: [bound(string), 'What the button that opens it says.'],
    content: [child, 'What is in it.'],
  },
  state: { open: false },
});

const Photo = defineComponent({
  description: 'A picture, and smaller ones to choose from.',
  props: {
    source: [bound(media), 'Where the picture is.'],
    words: [optional(bound(string)), 'What it shows.'],
    others: [optional(bound(rows('id', { id: [string, 'A name.'], source: [media, 'Where the picture is.'] }))), 'The smaller ones.'],
  },
});

const Sheet = defineComponent({
  description: 'Everything about one order.',
  props: {
    title: [bound(string), 'What was ordered.'],
    kind: [optional(choice('order')), 'What it is.'],
    unit: [optional(choice('kg'), 'kg'), 'What it is weighed in.'],
    count: [optional(bound(integer)), 'How many.'],
    price: [optional(bound(number)), 'What it costs.'],
    size: [optional(bound(choice('small', 'large'))), 'How big it is.'],
    tone: [optional(choice('good', 'bad', 'plain'), 'plain'), 'How to colour it.'],
    paid: [optional(bound(boolean)), 'Whether it is paid.'],
    open: [optional(boolean, true), 'Whether the lines are shown.'],
    tags: [optional(bound(listOf(string))), 'Words to find it by.'],
    buyer: [optional(bound(object({ name: [string, 'Who.'], age: [optional(integer), 'How old.'] }))), 'Who bought it.'],
    lines: [optional(bound(rows('id', {
      id: [string, 'A name.'],
      text: [optional(string), 'What it is.'],
      amount: [number, 'How many.'],
      tone: [optional(choice('good', 'bad', 'plain'), 'plain'), 'How to colour it.'],
      sent: [optional(boolean), 'Whether it is on its way.'],
      by: [optional(object({ name: [string, 'Who.'], tone: [optional(choice('good', 'bad'), 'good'), 'How to colour it.'] })), 'Who packed it.'],
      seal: [optional(choice('sealed')), 'Whether it is still closed.'],
      marks: [optional(listOf(number)), 'What was measured.'],
      steps: [optional(rows('@index', { text: [string, 'What was done.'] })), 'What was done.'],
    }))), 'What is in it.'],
  },
  derive: { 'lines.tagged': keyIn('tags'), 'lines.shade': when('lines.tone', { good: 1, bad: 2, plain: 0 }), 'lines.long': inPage(false) },
});

export default defineCatalog({
  catalogId: 'https://example.com/catalogs/controls/v1/catalog.json',
  title: 'Controls', description: 'A form, and what it shows.',
  components: { Entry, Question, Amount, Level, Reference, Player, Sections, Panels, Popup, Photo, Sheet },
});
