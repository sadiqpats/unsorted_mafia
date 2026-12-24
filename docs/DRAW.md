# Draw the Imposter

A one-phone, pass-and-play drawing game at `/draw` (host code needed to start). Everything runs in the browser; nothing is sent to the server except the host-code check.

## Setup
1. **Who's playing:** 3–30 players, names asked for up front (a second tap starts without them). **I'm playing too** decides the default for imposters: a playing host gets *Surprise me*, a host who only runs the game gets *I choose*. Either can be switched.
2. **What do you draw:** 🎬 Filmy (100 Bollywood films), 🤪 Quirky (100 silly scenes), or 🎲 Mix.
3. **Imposters:**
   - **Surprise me (auto):** 1 imposter, then 2, then (on a longer run) 3 or 4, and the last round of the run is a twist — **everyone** is the imposter, or **all but one** (one lonely person knows the word). A run is 3 or 4 rounds long, picked at random, then it starts again.
   - **I choose:** 1, 2, 3, 4, 5, All but 1, or Everyone, changeable before every round on the Next round step. Numbers that would make everyone the imposter at this table are greyed out.
   - **Secret hint** (on by default): imposters see a vague clue such as "comedy · money trouble". Hints are shared between cards so they don't give the word away.

## A round
Pass the phone → each player peeks (the word, or "You are the IMPOSTER" with the hint, on the same sketchbook page at the same size; it covers itself after 8 s) → everyone draws (optional 60/90 s timer) → the phone goes round once more for a secret vote (or skip it) → a caught imposter gets one last chance to say the word → reveal and scores → Next round step (imposters, new players).

**Points:** voting for an imposter = 1. An imposter who isn't caught = 2. A caught imposter who says the word steals the round: 2 for them, 0 for the voters. Twist rounds (everyone, or all but one) and skipped votes give no points.

Code: `src/client/draw/` — `imposters.ts` (the count logic, unit-tested in `tests/unit/draw.test.ts`), `score.ts` (vote and points, unit-tested), `words.ts` (cards + hints), `DrawImposter.tsx` (screens).
