/** The vote and the points of a Draw the Imposter round. Players are indexes: names can repeat. */
export type Scored = { imposters: number[]; size: number; /** votes[i] = who player i voted for; empty = the vote was skipped */ votes: number[]; /** a caught imposter guessed the word */ steal?: boolean };

/** Everyone (or all but one) was the imposter: nobody could have known, so no points and no last chance. */
export const isTwist = (r: Scored) => r.imposters.length >= r.size - 1;

/** Who got the most votes (several, on a tie). */
export function accused(r: Scored): number[] {
  const n = Array.from({ length: r.size }, (_, i) => r.votes.filter((v) => v === i).length);
  const top = Math.max(...n);
  return top ? n.flatMap((c, i) => (c === top ? [i] : [])) : [];
}

export const caught = (r: Scored) => (isTwist(r) ? [] : accused(r).filter((i) => r.imposters.includes(i)));

/** Voting for an imposter = 1. An imposter who isn't caught, or is caught and then guesses the word = 2 (and the steal wipes the voters' points). */
export function roundPoints(r: Scored): number[] {
  const got = caught(r);
  return Array.from({ length: r.size }, (_, i) => {
    if (isTwist(r) || !r.votes.length) return 0;
    if (r.imposters.includes(i)) return got.includes(i) && !r.steal ? 0 : 2;
    return !r.steal && r.imposters.includes(r.votes[i]) ? 1 : 0;
  });
}
