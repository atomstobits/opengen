/**
 * The money rule for every instruction OpenGen gives an assistant: find out the price first. Some
 * requests cost $0, and an assistant that looks at a $0 balance first asks for a payment nobody
 * needs. The balance matters only once a price is above $0.
 */

const LOOKS_AT_BALANCE =
  /\b(?:check|call|read|verify|use|show|review|get|run|confirm|inspect|after)\b.*?\bbalance\b/i;
/** Lists of tools or endpoints, where `balance` is a name and not a step. "Call balance and" is one. */
const NAME_LISTS =
  /(?<!\b(?:call|check|read|verify|use|run|review|get)(?: the)? `?)(?:\/v1\/|`)?balance`?(?:,| and) (?:\/v1\/|`)?(?:analytics|job_get)|(?:analytics|job_get)`?,(?: and)? (?:\/v1\/|`)?balance`?/gi;
const HAS_PRICE = /estimate_cost|pricing[/ ]estimate/i;
/** `balance` also names the connected workspace. That use is fine when the sentence says so. */
const ONLY_THE_WORKSPACE = /balance`? only to (?:confirm|check) [^.;]*workspace/i;
const ONLY_ABOVE_ZERO = /(?:above|more than) \$0|paid requests?|\$0 balance|insufficient_balance/i;
/** A job that credit already stopped has a price above $0. */
const ALREADY_STOPPED = /blocked on balance/i;

const sentences = (text: string) => text.split(/(?<=[.;:!?])\s+|\n+/).filter(Boolean);

/** The sentences that send an assistant to the balance before, or whatever, the price is. */
export function balanceBeforePrice(text: string): string[] {
  let priced = false;
  return sentences(text).filter((sentence) => {
    const step = sentence.replace(NAME_LISTS, '');
    const looks = LOOKS_AT_BALANCE.exec(step);
    const price = HAS_PRICE.exec(step);
    const pricedBefore =
      priced || Boolean(price && looks && price.index < looks.index + looks[0].length);
    priced ||= Boolean(price);
    if (!looks || ONLY_THE_WORKSPACE.test(step) || ALREADY_STOPPED.test(step)) return false;
    return !(pricedBefore && ONLY_ABOVE_ZERO.test(step));
  });
}

const SUBMITS =
  /\bgenerate\(|`generate`|MCP generate|opengen generate|call generate|\/v1\/generations\b(?!\/)/;
const ASKS =
  /\bapprov|\bconfirm|after I say yes|wait for a clear yes|ask the user|\bask (?:me|to make)/i;
/** Confirming the workspace or the connection is not an approval to spend. */
const CONFIRMS_SOMETHING_ELSE = /\bconfirm\b[^,.;:\n]*\b(?:workspace|connect\w*)\b/gi;

/** A yes given ahead of time. */
const APPROVES_AHEAD = /\b(?:you have my|is their|is your) approval\b/i;
/** The only one allowed: the cap in the same text makes the gateway refuse anything not free. */
const ONLY_IF_FREE = /approval at \$0 only/i;
const ZERO_CAP = /maxCostMicros"?:? ?0(?!\d)/;
/** The cap limits only managed billing. With `byok` the person's own provider charges them. */
const MANAGED = /\bmanaged\b/i;

/**
 * Whether a text that submits a generation leaves out the person's yes. It has to tell the
 * assistant to ask first, or say yes ahead of time to a request that cannot cost anything.
 */
export const submitsWithoutAsking = (text: string) => {
  if (!SUBMITS.test(text)) return false;
  if (APPROVES_AHEAD.test(text))
    return ![ONLY_IF_FREE, ZERO_CAP, MANAGED].every((part) => part.test(text));
  return !ASKS.test(text.replace(CONFIRMS_SOMETHING_ELSE, ''));
};

/** Words that let a request go without a price or a yes, or call it safe, because its cap is 0. */
const GOES_AT_ZERO =
  /\bunless\b.*maxCostMicros|\bneeds no price check|\bcan(?:not| ?never) (?:spend|cost)|\b(?:submit\w*|send|make)\b.*maxCostMicros`?"?:? ?0(?!\d)/i;
/** A request that is written out, with an input object inside it. */
const REQUESTS = /\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g;

/** The places that trust a cap of 0 and do not say that it needs managed billing. */
export const trustsAnyZeroCap = (text: string) =>
  [
    ...sentences(
      text.replace(REQUESTS, '{}').replaceAll('maxCostMicros: 0', 'maxCostMicros 0'),
    ).filter((sentence) => GOES_AT_ZERO.test(sentence)),
    ...(text.match(REQUESTS) ?? []).filter((request) => ZERO_CAP.test(request)),
  ].filter((part) => !MANAGED.test(part));

/**
 * The free image is made from words. An edit, or anything that starts from the person's own image,
 * needs its own operation and input, so a text that names the shortcut has to leave those out.
 */
export const makesAnyImageFromWords = (text: string) =>
  sentences(text).filter(
    (sentence) =>
      /\bname[sd]? no model|\bno model named/i.test(sentence) &&
      !/from words alone/i.test(sentence),
  );

/**
 * One key never makes two jobs, so a request whose job cannot be found goes out again with the same
 * key. These sentences forbid that too, and leave an assistant with nothing to do.
 */
export const forbidsTheSameKey = (text: string) =>
  sentences(text).filter((sentence) =>
    /\bnever (?:submit|send|call generate|generate)\b(?: \w+)* (?:again|twice|a second time)\b(?!.*\bnew key)/i.test(
      sentence,
    ),
  );
