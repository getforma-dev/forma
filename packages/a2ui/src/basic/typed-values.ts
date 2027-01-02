// What the five fields share: when a rule that failed is held against the person in front of it.
import { batch } from '@getforma/core';
import { hasFocus } from '../renderer/gestures.js';

/** What a field knows about its checks and about the person in it. */
interface Field {
  readonly value?: unknown;
  readonly invalid: boolean;
  readonly error: string;
  readonly hint: string;
  /** What the person did last, and after which value of the agent's: see `stageOf`. */
  readonly stage: number;
  readonly wrong: boolean;
}
/** How often the agent gave it another value, in fours: see `compiled.ts`. */
interface Counted { readonly '@value': number }

/** What a stage is above the number of the value that it is about, which the renderer counts in fours (`@value` in `compiled.ts`). */
export const TYPING = 1;
/** They type in a field that is marked wrong. */
export const MENDING = 2;
/** They went on to something else, or chose. */
const LEFT = 3;

/**
 * What the person did with the value that stands there. Nothing, which is less than one, before they were in the field, and
 * again after another value of the agent's: that one is no mistake of theirs.
 */
export const stageOf = (props: Pick<Field, 'stage'>): number => props.stage - (props as unknown as Counted)['@value'];

type Value = string | readonly string[] | undefined | 0;

/**
 * The stage by which a field is judged. At `TYPING` what fails is only shown as a hint, at `MENDING` it is marked as well,
 * and at `LEFT` it is marked and read out. Where nobody was yet, a value of the agent's is judged as if they had left it,
 * and an empty field as if they had only begun. Empty is nothing typed, nothing chosen, not ticked, and on a slider no
 * number: 0 is one.
 */
const heldAt = (props: Field, stage = stageOf(props), value = props.value as Value): number =>
  (stage > 0 ? stage : value === 0 || (value?.length ?? value) ? LEFT : TYPING);

/**
 * `problem` and `advice` are read out as they come. `quiet` is only seen, and read with the field, so typing is never talked
 * over. `own` is what the field itself finds wrong with its value, as a sentence, or nothing.
 */
export const judge = <P extends Field>(own: (props: P) => string) => ({
  wrong: (props: P): boolean => heldAt(props) > TYPING && (props.invalid || own(props) !== ''),
  problem: (props: P): string => (heldAt(props) === LEFT ? props.error || own(props) : ''),
  advice: (props: P): string => (heldAt(props) === LEFT ? props.hint : ''),
  quiet: (props: P): string => (heldAt(props) === LEFT ? '' : props.error || props.hint || own(props)),
});
export const judged = /* @__PURE__ */ judge(() => '');

interface Step { readonly event: Event; readonly props: Field; set(name: 'stage', stage: number): void }
type Write = () => void;

/** What they did, with the value that they gave by it, if any: in one, or half a word is judged for a moment. */
const enter = ({ props, set }: Step, stage: number, write?: Write): void => batch(() => {
  write?.();
  set('stage', (props as unknown as Counted)['@value'] + stage);
});

/**
 * For the `input`, the `change` and the `focusout` of a field: whether the person is still typing. What was wrong stays so
 * until it is right. When only the window loses the focus, the field keeps it, and a field that a browser fills in by
 * itself never had it. Neither has one that is judged with a whole form, which gets a `change`. Firefox and WebKit send one
 * on the way out too, before an answer that waited is in the field: so for who typed there, the `focusout` counts. From one
 * option to the next a person stays in the field.
 */
export function follow(step: Step, write?: Write): void {
  const { type, target, currentTarget, relatedTarget } = step.event as FocusEvent;
  if (type === 'input') enter(step, hasFocus(target as Element) ? (step.props.wrong ? MENDING : TYPING) : LEFT, write);
  else if (!hasFocus(target as Element) && (type === 'change' ? stageOf(step.props) < TYPING : stageOf(step.props) > 0 && !(currentTarget as Element).contains(relatedTarget as Element | null))) enter(step, LEFT);
}

/** Until they chose or left, a field that is not marked yet is not judged. One that is stays marked until it is right. */
const wait = (stage: number) => (step: Step, write?: Write): void => enter(step, step.props.wrong ? LEFT : stage, write);

/** They are in it, or move a slider and have not let go: what stands there now is not judged. */
export const under = wait(TYPING);
/** What they left does not count, until they let go. */
const held = wait(0);

/**
 * For a field in which a person chooses: to have been in it is enough. A press takes the focus away from the option that
 * had it, and gives it to the next one later or, in Safari, never. So who is in the field gets it at once on what they
 * press, and has not left, also when they let go beside it. A slider needs the press for itself, and there what the press
 * takes away is not held against them. A press on anything else, such as the legend, leaves the field as one outside does.
 */
export const visited = {
  focusin: under,
  mousedown(step: Step): void {
    const { event } = step;
    const target = event.target as HTMLInputElement;
    const control = target.closest('label')?.control;
    if (target.type === 'range') held(step);
    else if (control && hasFocus(event.currentTarget as Element)) {
      event.preventDefault();
      control.focus({ preventScroll: true });
    }
  },
  focusout: follow,
};

/** They chose. A choice is whole, so it is judged at once, and a reader that moves without the focus gives no other sign. */
export const chosen = wait(LEFT);
