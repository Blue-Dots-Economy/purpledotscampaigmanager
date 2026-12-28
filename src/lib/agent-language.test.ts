import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { detectAgentLanguage, isInboundAgent, isTestAgent, languageForStates, suggestAgent } from "./agent-language";

const AGENTS = [
  { agent_id: "1", name: "Hindi-Purple-Dots-Outbound-290720261133" },
  { agent_id: "2", name: "Hindi-Purple-Dots-Inbound-061020261110" },
  { agent_id: "3", name: "Purple Dots Telugu" },
  { agent_id: "4", name: "Purple Dots Telugu Inbound" },
  { agent_id: "5", name: "Purple Dots Assamese" },
];

test("reads the language out of an agent name", () => {
  strictEqual(detectAgentLanguage("Purple Dots Telugu Inbound"), "Telugu");
  strictEqual(detectAgentLanguage("Hindi-Purple-Dots-Outbound-290720261133"), "Hindi");
  strictEqual(detectAgentLanguage("Purple-dots-with-APIs-V2-Latest"), null);
});

test("tells an inbound agent from an outbound one", () => {
  strictEqual(isInboundAgent("Purple Dots Telugu Inbound"), true);
  strictEqual(isInboundAgent("Purple Dots Telugu"), false);
  // "Outbound" contains "bound" but not the word "inbound".
  strictEqual(isInboundAgent("Hindi-Purple-Dots-Outbound-290720261133"), false);
});

test("two states of one language resolve to that language", () => {
  const r = languageForStates(["Telangana", "Andhra Pradesh"]);
  strictEqual(r.language, "Telugu");
  deepStrictEqual(r.unknownStates, []);
});

test("states of different languages resolve to none", () => {
  const r = languageForStates(["Uttar Pradesh", "Telangana"]);
  strictEqual(r.language, null);
  deepStrictEqual(r.languages, ["Hindi", "Telugu"]);
});

test("an unmapped state never resolves, even beside a mapped one", () => {
  const r = languageForStates(["Uttar Pradesh", "West Bengal"]);
  strictEqual(r.language, null);
  deepStrictEqual(r.unknownStates, ["West Bengal"]);
});

test("picks the outbound agent of the cohort's language", () => {
  const s = suggestAgent(AGENTS, ["Telangana"]);
  strictEqual(s.agent?.agent_id, "3");
  strictEqual(s.language, "Telugu");
  strictEqual(s.why, "Telugu — matches Telangana.");
});

test("prefers outbound over the inbound half of a pair", () => {
  const s = suggestAgent([AGENTS[3]!, AGENTS[2]!], ["Telangana"]);
  strictEqual(s.agent?.name, "Purple Dots Telugu");
});

test("never falls back to an inbound agent, even as the only one", () => {
  // A launch places outbound calls. Dialling out with the inbound half of a pair is a real
  // call to a real person with the wrong script, so "none" is the only safe answer here.
  const s = suggestAgent([AGENTS[3]!], ["Telangana"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "No Telugu outbound agent on this Raya account. Choose one yourself.");
});

test("no state filter suggests nothing and says so", () => {
  const s = suggestAgent(AGENTS, []);
  strictEqual(s.agent, null);
  strictEqual(s.why, "Filter the cohort by state and an agent is chosen for you.");
});

test("a mixed-language cohort suggests nothing and names both", () => {
  const s = suggestAgent(AGENTS, ["Uttar Pradesh", "Telangana"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "This cohort spans Hindi and Telugu. Choose one agent yourself.");
});

test("a language with no agent on the account says which language is missing", () => {
  const s = suggestAgent(AGENTS, ["Karnataka"]);
  strictEqual(s.agent, null);
  strictEqual(s.language, "Kannada");
  strictEqual(s.why, "No Kannada outbound agent on this Raya account. Choose one yourself.");
});

test("an empty agent list never crashes and never guesses", () => {
  const s = suggestAgent([], ["Uttar Pradesh"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "No Hindi outbound agent on this Raya account. Choose one yourself.");
});

test("three states of one language read naturally", () => {
  const s = suggestAgent(AGENTS, ["Uttar Pradesh", "Bihar", "Madhya Pradesh"]);
  strictEqual(s.agent?.agent_id, "1");
  strictEqual(s.why, "Hindi — matches Uttar Pradesh, Bihar and Madhya Pradesh.");
});

/**
 * The live ALIMCO account on 28 Dec 2026 held 30 agents, 11 of them scratch builds. Before the
 * filter below, suggestAgent auto-selected a "… Tester - Purple Dots" for Assam, Karnataka,
 * Maharashtra and Odisha. These names are taken from that account verbatim.
 */
const LIVE_SHAPED = [
  { agent_id: "t1", name: "Kannada Tester - Purple Dots" },
  { agent_id: "t2", name: "TEST SLIM Purple Dots ALIMCO Hindi Outbound" },
  { agent_id: "t3", name: "Testing Agent- Purple Dots" },
  { agent_id: "t4", name: "Purple Dots Assamese Outbound Minified" },
  { agent_id: "p1", name: "Purple Dots Kannada Outbound 221020260256" },
];

test("marks a scratch build from its name", () => {
  strictEqual(isTestAgent("Kannada Tester - Purple Dots"), true);
  strictEqual(isTestAgent("TEST BASE Purple Dots ALIMCO Hindi Inbound"), true);
  strictEqual(isTestAgent("[Revised Test]Hindi-Purple-Dots-Inbound-061020261110"), true);
  strictEqual(isTestAgent("Purple Dots Assamese Outbound Minified"), true);
  strictEqual(isTestAgent("Purple Dots Kannada Outbound 221020260256"), false);
  // "Latest" ends in "test" but is not the word; a substring match would have skipped a real bot.
  strictEqual(isTestAgent("Purple-dots-with-APIs-V2-Latest"), false);
});

test("never suggests a test bot when a real one exists", () => {
  const s = suggestAgent(LIVE_SHAPED, ["Karnataka"]);
  strictEqual(s.agent?.agent_id, "p1");
});

test("suggests nothing rather than a test bot when only test bots exist", () => {
  const s = suggestAgent(LIVE_SHAPED, ["Uttar Pradesh"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "Every Hindi agent on this account is a test build. Choose one yourself.");
});

test("two real agents for one language are named, not silently ranked", () => {
  // Alphabetical order would have picked "Disability Support (Hindi)" over the ALIMCO master.
  // Neither is wrong on its face, so the account has no single right answer and the human picks.
  const s = suggestAgent([
    { agent_id: "h1", name: "Hindi-Purple-Dots-Outbound-290720261133" },
    { agent_id: "h2", name: "Disability Support (Hindi) - Needs Assessment & Support Centre Connect" },
  ], ["Uttar Pradesh"]);
  strictEqual(s.agent, null);
  strictEqual(s.language, "Hindi");
  strictEqual(
    s.why,
    "2 Hindi agents could run this: Disability Support (Hindi) - Needs Assessment & Support Centre Connect and Hindi-Purple-Dots-Outbound-290720261133. Choose one yourself.",
  );
});
