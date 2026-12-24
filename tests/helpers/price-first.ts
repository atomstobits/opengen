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

/**
 * Whether a text that submits a generation leaves out the person's yes. It has to tell the
 * assistant to ask first, or say yes ahead of time to a request that cannot cost anything.
 */
export const submitsWithoutAsking = (text: string) => {
  if (!SUBMITS.test(text)) return false;
  if (APPROVES_AHEAD.test(text)) return !(ONLY_IF_FREE.test(text) && ZERO_CAP.test(text));
  return !ASKS.test(text.replace(CONFIRMS_SOMETHING_ELSE, ''));
};
