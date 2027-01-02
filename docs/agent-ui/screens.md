# Screens: build one in Rust, send what changed, read what a person did

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

A surface is a list of components and the data that they show, and a screen is one surface or several. This page builds
a screen from its smallest form to a whole one: the desk of an evening school, with a form for who comes and a hundred
classes to take a place in. At the end you know the components that the standard brings, how a field and a press come
back to your agent, and what travels when one number on a long screen changes.

You have read [A conversation](conversation.md): `screen` of your trait gives the surfaces, and `reply` answers a
request. Here each surface is a function, and those functions are what this page is about.

## The smallest screen

```rust
/// The screen of the classes: a heading, and a line under it.
fn classes(count: usize, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let mut surface = Surface::new("classes", catalogs)?;
    surface
        .add("root", Column::new().children(["title", "hint"]))?
        .add("title", Text::new().text(format!("## {count} classes this term")))?
        .add("hint", Text::new().text("Take a place in one of them."))?;
    Ok(surface)
}
```

`Column` and `Text` are of `forma_a2ui::basic`, and `Surface`, `Catalog` and `Problem` of `forma_a2ui`. `screen` of
your trait hands it on with `Ok(surface.into())`. A person sees a heading and a line under it, in a frame with the
label of your `Setup`.

Three things make a surface.

- **Every component has an id**, which is its name on this surface, written as a name in Rust: `take_label`.
- **One of them is `root`.** The page draws from there.
- **A component names what stands in it, by id**: the `children` of a `Column`, the `child` of a `Button`. Nothing is
  nested in the code. The surface is a flat list, and the ids make the tree.

A `Text` reads Markdown, and that is how a line becomes a heading: the catalog has no other setting for one. Your
page has its `h1` already, so begin at `##`.

## The components

The standard's Basic Catalog has 18, and `forma_a2ui::basic` has a builder for each.

| To | Builder | What you set |
|---|---|---|
| Show words | `Text` | `text`. `variant(TextVariant::Caption)` for small print |
| Show a picture or a sign | `Image`, `Icon` | `url` and `description`; `name(IconNameChoice::Star)` |
| Play a film or a sound | `Video`, `AudioPlayer` | `url` |
| Put things under each other, or side by side | `Column`, `Row` | `children`, and `align` and `justify` |
| Repeat a component for each row of the data | `List` | `children`, from a path |
| Set something apart | `Card`, `Divider` | `child`; nothing |
| Show one of several at a time | `Tabs` | `tabs` |
| Open a box over the rest of the surface | `Modal` | `trigger` and `content` |
| Let a person act | `Button` | `child` and `action`. `variant(ButtonVariant::Primary)` for the one that matters |
| Let a person enter something | `TextField`, `CheckBox`, `ChoicePicker`, `Slider`, `DateTimeInput` | `label` and `value` |

Each also takes `weight`, its share of a `Row`, and `accessibility`, what a screen reader is told of it.

A mistake is found as early as it can be.

| The mistake | Found by | What you read |
|---|---|---|
| A setting that the component does not have: `Text::new().colour("red")` | The compiler | That there is no method named `colour` |
| A setting that it needs and did not get: a `Button` without its `action` | The compiler | That it `is not a component with every setting it needs` |
| A value of the wrong kind: a text where a number belongs | The compiler | The two types |
| An id a second time, or one that is no name | `add`, at its line | `Component 'title' is there twice.` |
| A child that never came | The whole, when it is drawn | `Dangling reference: component 'root' references non-existent component 'hint' in field 'children[1]'.` |
| A component that nothing names | The same | `Component 'more' is not reachable from 'root'.` |

The last two cannot be seen at one line, because a child may be added after its parent. They are found before
anything is sent, so no page gets half a screen. A page that is loaded comes without the surface, and your log hears
[`NOT_DRAWN`](troubleshooting.md#only-in-your-log) with the sentence of the table. A press is answered with an error:
the page keeps what it had, the person reads that the assistant could not finish, and your log hears
[`REPLY_FAILED`](troubleshooting.md#a-run-that-ends-with-an-error) with the same sentence.

## Data beside the components

What changes on a screen is better kept in its data than in its components. A component is bound to a place in the
data by `path`, and a `List` draws one component for each row that it finds at a path. This is the screen of the
classes, whole:

```rust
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
```

`path`, `Event` and `Accessibility` are of `forma_a2ui::typed`, and `call` is `forma_a2ui::basic::call`. What the
function reads is yours. `Desk` is the `State` of your trait, and `Who` is for the form below:

```rust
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
```

| | |
|---|---|
| `.data("/classes", json!(rows))` | Writes the rows into the data of the surface, at that place |
| `path("/classes").each("class")` | The component `class` is drawn once for each row there. It is written once, and the hundred rows are data |
| `.key("id")` | What tells a row from the others. The page then keeps what a person is doing in a row when the list changes its order. Without it rows are matched by their place |
| `path("title")`, without a slash | Read from the row that the component stands in. `path("/classes")`, with one, begins at the top of the data |
| `.weight(1)` | The name takes the room that the others leave |

## A text that is worked out

A setting takes a value, a `path`, or a call of one of the catalog's functions. Three of them stand in the row above.

| Call | Gives | In the first HTML |
|---|---|---|
| `call::FormatString` | A text with values in it: `${left}` from the row, `${/count}` from the top of the data | Yes |
| `call::FormatDate` | A day or a time by a pattern. `E d MMM` is a short weekday, the day and a short month | Empty, until the page runs |
| `call::FormatNumber`, `call::FormatCurrency` | A number or an amount, with the signs of the language | Empty, until the page runs |
| `call::Pluralize` | One of several texts, by a count: `one`, `other`, and the forms that other languages have | Empty, until the page runs |

The last three need what only a browser has: the words and the rules of each language. The server draws their place
empty, and the page fills it when its script runs, in the language of your page, which is `locale` of your `Setup`.
Where a day or an amount has to be there without scripts, write it in Rust, as the heading here, and send the text.

## A button and its event

A `Button` has an `action`, and an `Event` has a name. `take` above also has a context: `path("id")` is read from
the row when the person presses. So one button in the template is a hundred buttons, each with the number of its own
class. `reply` gets the press by its name:

```rust
if let Some(press) = turn.pressed("take") {
    // The number is what the page sent. One that no class has takes nothing.
    let id = press.context.get("id").and_then(Value::as_u64);
    let Some(class) = self.classes.iter().find(|class| Some(class.id) == id) else {
        return Ok(());
    };
    return take(turn, class).await;
}
```

A value that a context reads from the data is what a page sent. Look it up in what you have, as these lines do,
and never act on it as it stands. The words on a button are the same for every row, so `accessibility` gives each
a name of its own for a person who hears the page.

## A form that looks like one

People who follow the quickstart ask this first. A form is a `Card` around a `Column`: a heading, a line of small
print, the fields under each other with their labels, and one button that stands out.

```rust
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
```

```text
Your details
Who comes
We write to you once, when your place is sure.
Your name
[                                  ]
Say who comes.
E-mail
[                                  ]
An address such as ada@example.org.
How many of you
●───────────────────────────────  1
[ ] Tell me about next term
┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐
╎      Save      ╎
╎ Say who comes. ╎
└╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘
```

This is the form while it is empty. Each rule that does not hold yet shows its sentence as a hint, and the button is
dashed and says why. All of it is in the first HTML. When every rule holds, the sentences are gone, and the button has
the colour of your page's accent.

The box is the `Card`. The colours, the corners and the font are your page's: the
[quickstart](quickstart.md#4-a-colour) changes one. `Check` is of `forma_a2ui::typed`, `Entered` of
`forma_a2ui::conversation`, and `MOST` is 4.

Each field is bound to a place in the data, and writes there what the person enters.

| Field | Writes | Mind |
|---|---|---|
| `TextField` | A text. With `variant(TextFieldVariant::Number)` still a text, with a decimal point | Parse it, and hold it to a range. `LongText` is several lines, and `Obscured` hides what is typed |
| `CheckBox` | `true` or `false` | |
| `Slider` | A number between `min` and `max` | `steps` is how many steps there are from one end to the other |
| `ChoicePicker` | A list of the values that are chosen, also when only one may be | One may be chosen, and several with `variant(ChoicePickerVariant::MultipleSelection)`. Its `options` are `ChoicePickerOptions`, each with a `label` and a `value` |
| `DateTimeInput` | A text. With `enable_date` a day, `2027-02-03`, with `enable_time` a time, `17:30:00`, and with both `2027-02-03T17:30:00` | Begin with `""`, and set one of the two or both |

Give every place that a field is bound to a first value, as the four lines of `data` do. Then a change to the screen
cannot take away what was typed.

`send_data_model()` has the page say with each request what stands in the data of this surface. That is how a
field comes back: `showing.entered` in `screen` and `turn.entered` in `reply` have it, by the id of the surface and
the name in its data. The list of the classes is not built with it, so its hundred rows are never sent back.

What the person entered goes before what `sent` has, also on a page that is loaded next month: the thread keeps it. Here
both stand in the same thread. Where your first value comes from a row that others change too, call
`turn.entered.forget("details")` when you have saved the row, and then `turn.show()`. From then on the row fills the
fields. Without it an older name stands in the form of a newer row, and the next press on Save writes it back. And give
each such field a name of its own in the data, `/name` and not `/who/name`. What is entered counts for all of `who`, so
a word in one of its fields would hold the older row in the others.

## Rules that a field is held to

A `Check` is a condition and the sentence for when it fails. The condition is a call that gives true or false:
`call::Required`, `Email`, `Length`, `Numeric`, `Regex`, and `And`, `Or` and `Not` over those.

| On | What a person sees |
|---|---|
| Each of the five fields | The sentence under it, from the start, as a hint. The field is marked as wrong, and the sentence is read out, when the person leaves it wrong, or chooses something that fails |
| A `Button` | It takes no press while one of its rules fails, and says which. The Tab key still finds it, so a screen reader reads the reason there |

Who only passes through an empty `TextField` or `DateTimeInput` has typed nothing, and sees the hint and no mark. So
does who leaves a time half typed. An empty `ChoicePicker`, `CheckBox` or `Slider` that they passed is marked.

A value that comes from your agent and fails a rule is marked from the start, but for an empty one: `""`, an empty list,
`false`, and on a `Slider` no number. `0` is a number. And when your agent puts another value into a field, with
`turn.entered.set`, the field is what it was before the person was in it. So a form that you empty has no mark.

The rules are held by the page, for the person. A request can be written by anybody, so `reply` holds them again,
and adds what no page can know:

```rust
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
```

```rust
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
```

`LONGEST` is 60. After a refusal the fields keep what the person typed. The page has a sentence for each code, and
one line more for the labels of the next section:

```ts
// assistant.ts
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';

const main = document.querySelector('main')!;
export const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  // As `label_of` says it on the server.
  labelOf: id => (id === 'details' ? 'Your details' : undefined),
  tell: tellPerson(main.querySelector('#notice')!, {
    codes: {
      FORM_NOT_FILLED: 'Fill in your name and your e-mail first.',
      NOT_SIGNED_UP: 'Say who comes first, and save it.',
      CLASS_FULL: 'This class has fewer places left than you need.',
    },
  }),
});
```

## Two surfaces, and a label for each

`screen` of the trait gives both, the form first:

```rust
async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
    let form = details(showing.state, showing.entered, showing.catalogs)?;
    let list = classes(&self.classes, showing.state, showing.catalogs)?;
    Ok(Screen::from(form).and(list))
}
```

Each surface stands in a frame of its own, with a label that is the page's and that no agent can change. A person
who does not see the page tells the two apart by it. `label` of your `Setup` is the one for all of them, here
`"Classes"`, and a function gives one surface another:

```rust
/// The label of a surface that has one of its own. Every other surface has the label of the `Setup`.
fn label_of(surface_id: &str) -> Option<String> {
    (surface_id == "details").then(|| "Your details".to_owned())
}
```

It goes into `options` of the `Setup`, and the page says the same with `labelOf` of its script above:

```rust
Options { label_of: Some(label_of), ..Options::default() }
```

When only one of the two sides says it, a person hears one label and then the other, because the page writes its own
over the server's when its script runs.

## What goes over the line

`turn.show()` saves the state and then sends the screen. A page that has the last screen is sent what changed, as
messages of A2UI. The first press after a load may bring the whole screen, and every one after it brings what
changed.

Ada has saved her details, for two people, and presses **Take a place** in the 42nd of the hundred rows. For the list,
this goes over the line:

```text
{"updateDataModel":{"path":"/classes/41/left","surfaceId":"classes","value":10},"version":"1.0"}
```

That is 96 bytes. The row on the page keeps its elements, and one text in it changes.

Each surface of the screen is sent what changed of it, whichever one the person used. Nothing is sent of a surface that
did not change. Ada typed her details, pressed **Save** and took a place. Then she typed another address, and took two
more:

| Press | For the list | For the form |
|---|---|---|
| **Save** on the form | Nothing. The whole list is 9,937 bytes | Nothing: what Ada typed is on her page. The whole form is 1,793 bytes |
| **Take a place** in one row | 96 bytes | Nothing |
| The same after she typed another address | One message | The address that she typed, 100 bytes |
| **Take a place** once more | One message | Nothing |

What a person typed goes to the thread with the next press, so that a page which is loaded later shows it. Beside the
surface of the press it is sent back once, and in that surface it is not. So a long list may stand beside the form where
people press.

The page says with each request which surfaces it has: the one that was used, and up to 16 others, with names of 1,024
bytes together. One that it does not name is sent whole. The page keeps its elements also for a surface that comes again
as it was, so nobody sees it. It is bytes.

| | |
|---|---|
| Rows of a list | A number in one row is one message. A row more at the end is one, and in the middle the rows after it too |
| What a person typed | Is not written over by a change that did not touch its place in the data |
| A page that does not have the last screen | Another tab, or one that lost its connection: it is sent everything. So is a page that was just loaded, once: with its first request, or when it opens and asks for what the HTML did not bring |
| A surface that `screen` does not make any more | Leaves the page |
| A long life | After 256 messages of changes, or about 1 MB of them, a surface is sent whole once, so what a thread keeps of it has a bound |
| The most | A surface with all of its data has to fit into 1,048,576 bytes. A larger one is refused, and nothing is sent: show fewer rows |

## On a telephone

A `Column` and a `List` are as wide as what holds them. A `Row` is where a narrow screen shows.

- **A `Row` with a `weight` in it wraps.** When its children do not fit side by side, the last ones go to the next
  line, so no button is out of sight. The row of a class above has one, on its name.
- **A `Row` without one scrolls sideways**, in itself, and the page stays as wide as the screen. So does a row of
  only words and icons, which is a line of a table. If your page has the place in a grid or a flex box, let it get
  narrower than what is in it, or the page grows instead: `minmax(0, 1fr)` for the column, as the starter has it, or
  `min-inline-size: 0` on the place.
- Nothing in a row gets narrower than its longest word. A field, a slider and a picture keep a width to be used at.
- Put the fields of a form under each other. Two side by side are a `Row` of two, each with a `weight`.

[How it looks](look.md#a-telephone-large-text-and-the-other-ways-to-read-a-page) has the rules in full, with the
names for colours and space.

## What does not work yet

- **As said above**: only the surface that was used is sent as changes, a date, an amount and a plural are not in the
  first HTML, and no rule of a field is held by the server unless `reply` does it.

## Where to go from here

- [Tables and figures](tables.md) shows numbers from your own records, and [the first response](first-response.md)
  says how a screen gets into the first HTML. [The index](README.md#the-guides) lists the other guides.
- [`screens.rs`](../../crates/forma-a2ui/tests/guides/screens.rs) is the whole agent of this page, where tests run
  every line of Rust on it.
