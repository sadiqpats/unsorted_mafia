/**
 * Room codes and rejoin codes are short everyday words (SUN, BUN, PIN) so they are easy to say across a room.
 * Rules for this list: exactly 3 letters, easy to spell, and no word sounds like another word (no SEA/SEE, PEA/PEE).
 */
export const CODE_WORDS: readonly string[] = `
SUN BUN PIN CUP RAT CAT DOG COW PIG OWL FOX BAT YAK HEN EMU APE BUS CAR VAN JET BOX KEY PEN MAP
HAT CAP BAG BED FAN JAR MUG POT PAN LOG NUT EGG JAM YAM OAK SKY WEB ZIP GUM TOY RUG MOP TUB
LID DOT ARM LEG LIP GEM ZOO GYM SPA FIG PIE AXE ANT BEE ELK EEL COD RAM KID CUB DEN HUT TAP
TIN MUD FOG BAY RAY TOP KIT NET BIB TIE WIG INK JUG POD RIB HAM MAT POP WOK DIP
SIP ZEN LAB LAP PAD PAL PAW PEG PET RIM ROD SAW SOY TAG TAN TUG URN VET WAX
`
  .trim()
  .split(/\s+/)
  .filter((w) => /^[A-Z]{3}$/.test(w));

const WORD_SET = new Set(CODE_WORDS);

/** Letters and digits only, upper case: "  cup " and "c-u-p" both become "CUP". */
export const normalizeCode = (s: string) => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

/** True when the text is a whole word from the list (so the join box can look it up straight away). */
export const isCodeWord = (s: string) => WORD_SET.has(normalizeCode(s));
