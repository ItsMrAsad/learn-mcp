import type { Embed } from "./embeddings.ts";

// This offline substitute tests the retrieval pipeline, not model quality.
const topics = [
  /discount|markdown|price break/i,
  /returns?|send back|refund/i,
  /credit|invoice|pay later/i,
  /damaged|broken|damage/i,
  /minimum|smallest|order floor/i,
  /vaccine|medical cooler|immunization/i,
  /chilled|perishables|insulated box/i,
  /temperature recorder|temperature logger|monitor conditions/i,
  /frozen pack|ice pack/i,
];

export const testEmbed: Embed = async (texts) => texts.map((text) => {
  const topic = topics.findIndex((pattern) => pattern.test(text));
  const vector = Array<number>(1_024).fill(0);
  vector[topic < 0 ? 1_023 : topic] = 1;
  return vector;
});
