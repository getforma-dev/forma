// What the fields that a person types in share: when a rule that failed is held against them.

/** What a field knows about its checks and about the person in it. */
interface Typed {
  readonly value?: string;
  readonly invalid: boolean;
  readonly error: string;
  readonly hint: string;
  /** Nothing before the first key. Then "typing", or "mending" in a field that is marked wrong, and "left" once they went on to something else. */
  readonly stage: string;
  readonly wrong: boolean;
}

/** An empty field is not wrong before a person was in it, and neither is a word that is half typed. The rule is shown all the same. */
const early = ({ stage, value }: Typed): boolean => stage === 'typing' || (stage === '' && !value);

/** Whether nothing is to be read out now. What is marked wrong stays marked while a person corrects it, and is only seen. */
const hushed = (props: Typed): boolean => props.stage === 'mending' || early(props);

/** `problem` and `advice` are read out as they come. `quiet` is only seen, and read with the field, so typing is never talked over. */
export const judged = {
  wrong: (props: Typed): boolean => props.invalid && !early(props),
  problem: (props: Typed): string => (hushed(props) ? '' : props.error),
  advice: (props: Typed): string => (hushed(props) ? '' : props.hint),
  quiet: (props: Typed): string => (hushed(props) ? props.error || props.hint : ''),
};

interface Step { readonly event: Event; readonly props: Typed; set(name: 'stage', stage: string): void }

/**
 * For the `input`, the `change` and the `focusout` of a field: whether the person is still typing. What was wrong stays so until it is
 * right. Call it before the value is written, or half a word is judged for a moment. When only the window loses the focus,
 * the field keeps it, and a field that a browser fills in by itself never had it. Neither has one that is judged with a
 * whole form, which gets a `change`.
 */
export function follow({ event, props, set }: Step): void {
  const field = event.target as Element;
  if ((field.getRootNode() as Document | ShadowRoot).activeElement !== field) {
    if (event.type !== 'focusout' || props.stage !== '') set('stage', 'left');
  } else if (event.type === 'input') set('stage', props.wrong ? 'mending' : 'typing');
}
