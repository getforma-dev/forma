// The desk of a bicycle workshop: what an application of its own draws, with the actions that it handles. It is whole
// without the Basic Catalog, so that a model can draw a screen with it alone (evals/agent-ui).
import {
  action, boolean, bound, children, choice, date, defineCatalog, defineComponent, keyIn, named, number, optional, rows, string, when,
} from '@getforma/a2ui/define';

const Tone = named('Tone', choice('plain', 'good', 'warn', 'bad'), 'What it means for the reader. It chooses a colour.');

const Page = defineComponent({
  description: 'The whole screen: a heading and what stands under it. It is the root.',
  props: {
    title: [bound(string), 'The heading of the screen.'],
    children: [children, 'What stands under the heading, from the top down.'],
  },
  allowedParents: ['Surface'],
});

const Group = defineComponent({
  description: 'A part of the screen with a heading of its own.',
  props: {
    title: [optional(bound(string)), 'The heading of the part.'],
    children: [children, 'What is in it.'],
    across: [optional(boolean), 'Puts what is in it side by side. Without it, one stands under the other.'],
  },
  allowedParents: ['Page', 'Group'],
});

const Note = defineComponent({
  description: 'A sentence for the reader.',
  props: {
    text: [bound(string), 'The sentence.'],
    tone: optional(Tone, 'plain'),
  },
});

const Fact = defineComponent({
  description: 'One figure or word with its name, such as "Waiting" and "4".',
  props: {
    label: [bound(string), 'What it is.'],
    value: [bound(string), 'The figure or the word. A number is shown as it is.'],
    tone: optional(Tone, 'plain'),
  },
});

const JobTable = defineComponent({
  description: 'The repair jobs, one in a row. A person can open one.',
  props: {
    jobs: [bound(rows('id', {
      id: [string, 'The number of the job, such as "J-104".'],
      bike: [string, 'Which bicycle.'],
      owner: [string, 'Whose it is.'],
      status: [choice('waiting', 'in_work', 'ready', 'collected'), 'How far the repair is.'],
      due: [optional(date), 'The day it is promised for.'],
      price: [optional(number), 'What it costs, in euros.'],
    })), 'The jobs, in the order to show them.'],
    selected: [optional(bound(string)), 'The id of the job that is open. Bind it: pressing a row writes it.'],
    open: [optional(action('open_job', { job: 'selected' })), 'Raised when a person presses a row, after `selected` is written.'],
  },
  derive: {
    'jobs.current': keyIn('selected'),
    'jobs.state': when('jobs.status', { waiting: 'Waiting', in_work: 'In work', ready: 'Ready', collected: 'Collected' }),
  },
  allowedParents: ['Page', 'Group'],
});

const Field = defineComponent({
  description: 'A line that a person types.',
  props: {
    label: [bound(string), 'What to type.'],
    value: [bound(string), 'What was typed. Bind it: typing writes it.'],
    kind: [optional(choice('line', 'phone', 'email'), 'line'), 'What is typed there.'],
  },
  derive: { type: when('kind', { line: 'text', phone: 'tel', email: 'email' }) },
});

const Choice = defineComponent({
  description: 'Lets a person choose one of a few.',
  props: {
    label: [bound(string), 'The question.'],
    options: [rows('value', {
      value: [string, 'What is written when it is chosen.'],
      label: [string, 'What a person reads.'],
    }), 'What there is to choose from.'],
    chosen: [bound(string), 'The value of the chosen one. Bind it: choosing writes it.'],
  },
  derive: { 'options.picked': keyIn('chosen') },
});

const Switch = defineComponent({
  description: 'Something that is on or off.',
  props: {
    label: [bound(string), 'What it turns on.'],
    on: [bound(boolean), 'Whether it is on. Bind it: pressing writes it.'],
  },
});

const Command = defineComponent({
  description: 'A button for one of the things the workshop does.',
  props: {
    label: [bound(string), 'What the button says.'],
    does: [choice('book_repair', 'mark_ready', 'call_owner', 'print_ticket', 'add_part'), 'What the workshop does when it is pressed.'],
    look: [optional(choice('main', 'plain', 'danger'), 'plain'), 'How much it stands out. One button on a screen is `main`.'],
    run: [action('run', { does: 'does', job: [string, 'The id of the job it is about, such as "J-104". For `book_repair` there is none yet: write "".'] }), 'Raised when a person presses the button.'],
  },
});

export default defineCatalog({
  catalogId: 'https://example.com/catalogs/workshop/v1/catalog.json',
  title: 'Workshop desk',
  description: 'What the desk of a bicycle workshop can draw.',
  instructions: 'The root is one Page. Put at most one JobTable on a screen. Money is in euros.',
  components: { Page, Group, Note, Fact, JobTable, Field, Choice, Switch, Command },
});
