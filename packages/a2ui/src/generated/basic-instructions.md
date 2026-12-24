# A2UI Basic Catalog. Unified catalog of basic A2UI components and functions.

Its "catalogId" is "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json". The types, components and functions are written as TypeScript-like signatures. `?` marks an optional setting and `=` its default. You write JSON.

## Types
type ComponentId = string  // A letter or _, then letters, digits and _
type Child = ComponentId  // The id of one other component
type ChildList = ComponentId[] | {
  componentId: ComponentId
  path: string  // The path to the list of component property objects in the data model.
}
type DataBinding = {
  "@path": string  // A JSON Pointer path to a value in the data model.
}
type DynamicValue = string | number | boolean | any[] | object | DataBinding | FunctionCall  // A value that can be a literal, a path, or a function call returning any type.
type DynamicString = string | DataBinding | FunctionCall  // Represents a string
type DynamicNumber = number | DataBinding | FunctionCall  // Represents a value that can be either a literal number, a path to a number in the data model, or a function call returning a number.
type DynamicBoolean = boolean | DataBinding | FunctionCall  // A boolean value that can be a literal, a path, or a function call returning a boolean or a validation result object (coerced to its 'valid' boolean).
type DynamicStringList = string[] | DataBinding | FunctionCall  // Represents a value that can be either a literal array of strings, a path to a string array in the data model, or a function call returning a string array.
type CheckRule = {
  condition: DataBinding | FunctionCall  // Path or function call evaluating to a structured validation result object or a boolean.
  message?: string  // Optional error message. Overrides the default message returned by a condition function call; used as a fallback when a @path-bound ValidationResult omits message.
}  // A single validation check rule applied to an input component. The condition function or path evaluates to a structured validation result object or a boolean (which is coerced to a validation result object).
type Action = {
  event: {
    name: string  // The name of the action to be dispatched to the agent.
    userMessage?: DynamicString  // An optional human-readable message describing the action performed by the user, resolved by the renderer and included in the outbound action message.
    context?: {[name: string]: DynamicValue}  // A JSON object containing the key-value pairs for the action context. Values can be literals or paths. Use literal values unless the value must be dynamically bound to the data model. Do NOT use paths for static IDs.
  }  // The event to dispatch to the agent.
} | {functionCall: FunctionCall}  // Defines an interaction handler that can either trigger an agent-side event or execute a local renderer-side function.
type FunctionCall = {"@call": name; args: {…}}  // Calls a function by name. {"@call": "@index", args?: {offset?: number}} gives the item's position (from 0) inside a list template
type Weight = number  // The relative weight of this component within a Row or Column. This is similar to the CSS 'flex-grow' property. Note: this may ONLY be set when the component is a direct descendant of a Row or Column.

## Components
Written as {"id": ComponentId, "component": "<name>", …settings}.

Text {
  text: DynamicString  // The text content to display. While simple Markdown formatting is supported (i.e. without HTML, images, or links), utilizing dedicated UI components is generally preferred for a richer and more structured presentation.
  variant?: "caption" | "body" = "body"  // A hint for the base text style.
  weight?: Weight
}

Image {
  url: DynamicString  // The URL of the image to display.
  description?: DynamicString  // Accessibility text for the image.
  fit?: "contain" | "cover" | "fill" | "none" | "scaleDown" = "fill"  // Specifies how the image should be resized to fit its container. This corresponds to the CSS 'object-fit' property.
  variant?: "icon" | "avatar" | "smallFeature" | "mediumFeature" | "largeFeature" | "header" = "mediumFeature"  // A hint for the image size and style.
  weight?: Weight
}

Icon {
  name: "accountCircle" | "add" | "arrowBack" | "arrowForward" | "attachFile" | "calendarToday" | "call" | "camera" | "check" | "close" | "delete" | "download" | "edit" | "event" | "error" | "fastForward" | "favorite" | "favoriteOff" | "folder" | "help" | "home" | "info" | "locationOn" | "lock" | "lockOpen" | "mail" | "menu" | "moreVert" | "moreHoriz" | "notificationsOff" | "notifications" | "pause" | "payment" | "person" | "phone" | "photo" | "play" | "print" | "refresh" | "rewind" | "search" | "send" | "settings" | "share" | "shoppingCart" | "skipNext" | "skipPrevious" | "star" | "starHalf" | "starOff" | "stop" | "upload" | "visibility" | "visibilityOff" | "volumeDown" | "volumeMute" | "volumeOff" | "volumeUp" | "warning" | {svgPath: DynamicString} | DataBinding  // The name of the icon to display.
  weight?: Weight
}

Video {
  url: DynamicString  // The URL of the video to display.
  posterUrl?: DynamicString  // The URL of the poster image to display before the video plays.
  weight?: Weight
}

AudioPlayer {
  url: DynamicString  // The URL of the audio to be played.
  description?: DynamicString  // A description of the audio, such as a title or summary.
  weight?: Weight
}

// A layout component that arranges its children horizontally. To create a grid layout, nest Columns within this Row.
Row {
  children: ChildList  // Defines the children. Use an array of strings for a fixed set of children, or a template object to generate children from a data list. Children cannot be defined inline, they must be referred to by ID.
  justify?: "center" | "end" | "spaceAround" | "spaceBetween" | "spaceEvenly" | "start" | "stretch" = "start"  // Defines the arrangement of children along the main axis (horizontally). Use 'spaceBetween' to push items to the edges, or 'start'/'end'/'center' to pack them together.
  align?: "start" | "center" | "end" | "stretch" = "stretch"  // Defines the alignment of children along the cross axis (vertically). This is similar to the CSS 'align-items' property, but uses camelCase values (e.g., 'start').
  weight?: Weight
}

// A layout component that arranges its children vertically. To create a grid layout, nest Rows within this Column.
Column {
  children: ChildList  // Defines the children. Use an array of strings for a fixed set of children, or a template object to generate children from a data list. Children cannot be defined inline, they must be referred to by ID.
  justify?: "start" | "center" | "end" | "spaceBetween" | "spaceAround" | "spaceEvenly" | "stretch" = "start"  // Defines the arrangement of children along the main axis (vertically). Use 'spaceBetween' to push items to the edges (e.g. header at top, footer at bottom), or 'start'/'end'/'center' to pack them together.
  align?: "center" | "end" | "start" | "stretch" = "stretch"  // Defines the alignment of children along the cross axis (horizontally). This is similar to the CSS 'align-items' property.
  weight?: Weight
}

List {
  children: ChildList  // Defines the children. Use an array of strings for a fixed set of children, or a template object to generate children from a data list.
  direction?: "vertical" | "horizontal" = "vertical"  // The direction in which the list items are laid out.
  align?: "start" | "center" | "end" | "stretch" = "stretch"  // Defines the alignment of children along the cross axis.
  weight?: Weight
}

Card {
  child: Child  // The ID of the single child component to be rendered inside the card. To display multiple elements, you MUST wrap them in a layout component (like Column or Row) and pass that container's ID here. Do NOT pass multiple IDs or a non-existent ID.
  weight?: Weight
}

Tabs {
  tabs: {
    title: DynamicString  // The tab title.
    child: Child  // The ID of the child component.
  }[] /* at least 1 */  // An array of objects, where each object defines a tab with a title and a child component.
  weight?: Weight
}

Modal {
  trigger: Child  // The ID of the component that opens the modal when interacted with (e.g., a button).
  content: Child  // The ID of the component to be displayed inside the modal.
  weight?: Weight
}

Divider {
  axis?: "horizontal" | "vertical" = "horizontal"  // The orientation of the divider.
  weight?: Weight
}

Button {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  child: Child  // The ID of the child component. Use a 'Text' component for a labeled button. Only use an 'Icon' if the requirements explicitly ask for an icon-only button.
  variant?: "default" | "primary" | "borderless" = "default"  // A hint for the button style. If omitted, a default button style is used. 'primary' indicates this is the main call-to-action button. 'borderless' means the button has no visual border or background, making its child content appear like a clickable link.
  action: Action
  weight?: Weight
}

TextField {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  label: DynamicString  // The text label for the input field.
  value: DynamicString  // The value of the text field.
  placeholder?: DynamicString  // The placeholder text for the input field.
  variant?: "longText" | "number" | "shortText" | "obscured" = "shortText"  // The type of input field to display.
  weight?: Weight
}

CheckBox {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  label: DynamicString  // The text to display next to the checkbox.
  value: DynamicBoolean  // The current state of the checkbox (true for checked, false for unchecked).
  weight?: Weight
}

// A component that allows selecting one or more options from a list.
ChoicePicker {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  label?: DynamicString  // The label for the group of options.
  variant?: "multipleSelection" | "mutuallyExclusive" = "mutuallyExclusive"  // A hint for how the choice picker should be displayed and behave.
  options: {
    label: DynamicString  // The text to display for this option.
    value: string  // The stable value associated with this option.
  }[]  // The list of available options to choose from.
  value: DynamicStringList  // The list of currently selected values. This should be bound to a string array in the data model.
  displayStyle?: "checkbox" | "chips" = "checkbox"  // The display style of the component.
  filterable?: boolean = false  // If true, displays a search input to filter the options.
  weight?: Weight
}

Slider {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  label?: DynamicString  // The label for the slider.
  min?: number = 0  // The minimum value of the slider.
  max: number  // The maximum value of the slider.
  value: DynamicNumber  // The current value of the slider.
  steps?: number /* whole, at least 1 */  // The number of discrete divisions in the slider range. If specified, the slider will snap to discrete values.
  weight?: Weight
}

DateTimeInput {
  "@checks"?: CheckRule[]  // A list of validation check rules to perform on the component.
  value: DynamicString  // The selected date and/or time value in ISO 8601 format. If not yet set, initialize with an empty string.
  enableDate?: boolean = false  // If true, allows the user to select a date.
  enableTime?: boolean = false  // If true, allows the user to select a time.
  min?: DynamicString  // The minimum allowed date/time in ISO 8601 format. A fixed value is written as date "2026-01-31" or time "09:30:00Z" or date-time "2026-01-31T09:30:00Z".
  max?: DynamicString  // The maximum allowed date/time in ISO 8601 format. A fixed value is written as date "2026-01-31" or time "09:30:00Z" or date-time "2026-01-31T09:30:00Z".
  label?: DynamicString  // The text label for the input field.
  weight?: Weight
}

## Functions
Written as {"@call": "<name>", "args": {…}}.

required({value: any /* The value to check. */}): validationResult  // Checks that the value is not null, undefined, or empty.
regex({value: DynamicString; pattern: string /* The regular expression to search for in the value. Uses the A2UI regex dialect: a portable subset of ECMAScript pattern syntax in Unicode mode with no flags. Matching is case-sensitive, '.' excludes line terminators, and '^' and '$' match only at the ends of the value. Backreferences, lookbehind, named groups and '\p{...}' are not allowed. Patterns longer than 256 code points or that could backtrack catastrophically are rejected. */}): validationResult  // Checks that the value matches a regular expression string.
length({value: string | any[] | DataBinding | FunctionCall /* The string or array whose length to check. */; min?: number /* whole, at least 0 */ /* The minimum allowed length. */; max?: number /* whole, at least 0 */ /* The maximum allowed length. */}): validationResult  // Checks string or array length constraints. Needs at least one of: min, max.
numeric({value: DynamicNumber; min?: number /* The minimum allowed value. */; max?: number /* The maximum allowed value. */}): validationResult  // Checks numeric range constraints. Needs at least one of: min, max.
email({value: DynamicString}): validationResult  // Checks that the value is a valid email address.
formatString({value: DynamicString}): string  // Performs string interpolation of data model values and other functions in the catalog functions list and returns the resulting string. The value string can contain interpolated expressions in the `${expression}` format. Supported expression types include: JSON Pointer paths to the data model (e.g., `${/absolute/path}` or `${relative/path}`), and renderer-side function calls (e.g., `${now()}`). Function arguments must be named (e.g., `${formatDate(value:${/currentDate}, format:'MM-dd')}`). To include a literal `${` sequence, escape it as `\${`.
formatNumber({value: DynamicNumber /* The number to format. */; decimals?: DynamicNumber /* Optional. The number of decimal places to show. Defaults to 0 or 2 depending on locale. */; grouping?: DynamicBoolean /* Optional. If true, uses locale-specific grouping separators (e.g. '1,000'). If false, returns raw digits (e.g. '1000'). Defaults to true. */}): string  // Formats a number with the specified grouping and decimal precision.
formatCurrency({value: DynamicNumber /* The monetary amount. */; currency: DynamicString /* The ISO 4217 currency code (e.g., 'USD', 'EUR'). */; decimals?: DynamicNumber /* Optional. The number of decimal places to show. Defaults to 0 or 2 depending on locale. */; grouping?: DynamicBoolean /* Optional. If true, uses locale-specific grouping separators (e.g. '1,000'). If false, returns raw digits (e.g. '1000'). Defaults to true. */}): string  // Formats a number as a currency string.
formatDate({value: DynamicValue /* The date to format. */; format: DynamicString /* A Unicode TR35 date pattern string. Token Reference: - Year: 'yy' (26), 'yyyy' (2026) - Month: 'M' (1), 'MM' (01), 'MMM' (Jan), 'MMMM' (January) - Day: 'd' (1), 'dd' (01), 'E' (Tue), 'EEEE' (Tuesday) - Hour (12h): 'h' (1-12), 'hh' (01-12) - requires 'a' for AM/PM - Hour (24h): 'H' (0-23), 'HH' (00-23) - Military Time - Minute: 'mm' (00-59) - Second: 'ss' (00-59) - Period: 'a' (AM/PM) Examples: - 'MMM dd, yyyy' -> 'Jan 16, 2026' - 'HH:mm' -> '14:30' (Military) - 'h:mm a' -> '2:30 PM' - 'EEEE, d MMMM' -> 'Friday, 16 January' */}): string  // Formats a timestamp into a string using a pattern.
pluralize({value: DynamicNumber /* The numeric value used to determine the plural category. */; zero?: DynamicString /* String for the 'zero' category (e.g., 0 items). */; one?: DynamicString /* String for the 'one' category (e.g., 1 item). */; two?: DynamicString /* String for the 'two' category (used in Arabic, Welsh, etc.). */; few?: DynamicString /* String for the 'few' category (e.g., small groups in Slavic languages). */; many?: DynamicString /* String for the 'many' category (e.g., large groups in various languages). */; other: DynamicString /* The default/fallback string (used for general plural cases). */}): string  // Returns a localized string based on the count. Explicit 'zero' (when value is 0), 'one' (when value is 1), and 'two' (when value is 2) arguments take precedence when provided; otherwise resolves the Common Locale Data Repository (CLDR) plural category (zero, one, two, few, many, other). Requires an 'other' fallback. For English, just use 'one' and 'other'.
openUrl({url: string | DataBinding | FunctionCall /* The URL to open. A fixed value is written as uri "https://example.com/a". */}): void  // Opens the specified URL in a browser or handler (requires user activation). This function has no return value. Only from an action.
and({values: DynamicBoolean[] /* at least 2 */ /* The list of boolean values to evaluate. */}): boolean  // Performs a logical AND operation on a list of boolean values.
or({values: DynamicBoolean[] /* at least 2 */ /* The list of boolean values to evaluate. */}): boolean  // Performs a logical OR operation on a list of boolean values.
not({value: DynamicBoolean /* The boolean value to negate. */}): boolean  // Performs a logical NOT operation on a boolean value.

## Instructions of this catalog
For layout, use the Row and Column components to organize other components.

## Catalog Guidelines

1. String Concatenation & Formatting: A2UI does not support binary operators like '+' or formatting symbols. To concatenate strings or dynamically inject data bindings into text, you must use the catalog function `formatString(value)` where the value string contains placeholders formatted as `${expression}`:
   formatString("Hello ${/user/name}")

2. Strict Hierarchy: You must strictly adhere to the requested component nesting and hierarchy. If the prompt specifies that a component is 'inside' or 'contained in' another component, you MUST place it as a child of that specific component, not as a sibling or in a different container.

3. Validation Checks: When components support validation checks, specify any custom error messages directly as the 'message' inside the check. Do NOT create separate text-display components to display validation errors.

## Examples

Example 1: Dynamic text form
```json
[
  {
    "version": "1.0",
    "createSurface": {
      "surfaceId": "main",
      "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      "components": [
        {
          "id": "root",
          "component": "Column",
          "children": ["repField", "valueField"]
        },
        {
          "id": "repField",
          "component": "TextField",
          "label": "Representative",
          "value": {"@path": "/form/rep"},
          "placeholder": "Enter name"
        },
        {
          "id": "valueField",
          "component": "TextField",
          "label": "Deal Value",
          "value": {"@path": "/form/value"},
          "placeholder": "0.00",
          "variant": "number",
          "@checks": [
            {
              "condition": {
                "@call": "required",
                "args": {"value": {"@path": "/form/value"}}
              },
              "message": "Deal value is required."
            }
          ]
        }
      ],
      "dataModel": {
        "form": {
          "rep": "John Doe",
          "value": 1500.00
        }
      }
    }
  }
]
```

Example 2: Dynamic list with templates
```json
[
  {
    "version": "1.0",
    "createSurface": {
      "surfaceId": "main",
      "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      "components": [
        {
          "id": "root",
          "component": "Card",
          "child": "breedList"
        },
        {
          "id": "breedList",
          "component": "List",
          "children": {
            "path": "/breeds",
            "componentId": "breedTemplate"
          },
          "direction": "horizontal"
        },
        {
          "id": "breedTemplate",
          "component": "Image",
          "url": {"@path": "url"}
        }
      ],
      "dataModel": {
        "breeds": [
          {
            "url": "https://example.com/poodle.jpg"
          },
          {
            "url": "https://example.com/lab.jpg"
          }
        ]
      }
    }
  }
]
```
