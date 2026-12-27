# Real runs

## Latest: seeing the turn as it happens, scenario 1 once, on Opus 5.5 at low effort

In `seamless/`, run on 2026-12-27 after the server began to say each step as it starts, and to send each goal as soon as it is written.

| Scenario | Run 1 |
|---|---|
| 1 full dump | pass |

The first word came at 6.0 s and the turn ended at 13.9 s. The trim card came with the first reply.

The same message was then sent from the app itself in WebKit, on the version before (v29) and after (v30), with the real API. Times are seconds from the tap on send. In the second pair the session check was held for 5 seconds, to copy a sleeping server.

| | v29 | v30 | v29, held | v30, held |
|---|---|---|---|---|
| First status text | none | 0.01 | 0.8 | 0.01 |
| First word | 7.5 | 8.0 | 11.3 | 7.1 |
| Card in place | 15.4 | 8.4 | 19.2 | 7.8 |
| First goal on it | 15.4 | 9.2 | 19.2 | 8.7 |
| Card complete | 15.4 | 15.8 | 19.2 | 15.2 |

Each column is one run, and how long Claude thinks before the first word changes by a second or two between runs. That time is not shorter in v30. What changed is that nothing waits on the session check, and that the card is there from its first moment.

Spend was $0.56 in all, with the probes that showed when the goals arrive: $0.04 for the scenario and $0.52 for the rest.

## Earlier: the trim follow up with nothing forced, scenarios 1 and 19 once, on Opus 5.5 at low effort

In `auto-trim/`, run on 2026-12-27 after every request went to `tool_choice` auto, since Opus 5.5 turns away a request that forces a tool.

| Scenario | Run 1 |
|---|---|
| 1 full dump | pass |
| 19 rambling | pass |

The correction fired in 0 of 3 turns: both first replies came with their trim card. In scenario 19 the plan check retried once and still had 4 flags, all on light evenings, and the planning turn took 52 seconds to its first word. The reading goal was lowered from 9 to 5 there, while the plan kept it on all 9 days. No check looks for that.

So the correction was also run on its own, twice, with four goals of 8 sessions each and a first reply written by hand that called no `suggest_trim`. The follow up went to the real API.

| First reply | Follow up | Trim card |
|---|---|---|
| "All four are in." | auto, no 400 | run 8 to 5, gym 8 to 5, Rentletter 8 to 6, music 8 to 6 |
| The same, then a lighter version offered in words | auto, no 400 | run 8 to 5, gym 8 to 4, Rentletter 8 to 6, music 8 to 6 |

The old shape, with `suggest_trim` forced, was sent once to compare and came back as a 400.

Spend was $0.36: $0.30 for the scenarios, where the usage table matched, and $0.06 for the correction.

## Earlier: the trim check, scenarios 1, 2 and 19 three times, on Opus 5.5 at low effort

In `trim-check/`, run on 2026-09-30 after the server began to check every planning turn for a trim offered in words with no card, or goals past a comfortable load (3 sessions a day) with no trim. Either one gets one follow up request, and the harness counts each one.

| Scenario | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| 1 full dump | pass | pass | pass |
| 2 book and trim | pass | pass | pass |
| 19 rambling | pass | fail | pass |

The correction fired in 0 of 12 turns. Six replies offered a trim (scenarios 1 and 19, every run), and all six came with their trim card on the first call. Every turn now fails if its final reply offers a trim with no card, and none did. Scenario 19 run 2 failed only on length: its second reply was 49 words, over the 40 allowed.

Spend was $1.37, and the usage table matched.

## Earlier: the brief and fixed commitments, scenarios 1, 2, 19, 23 and 24 twice, on Opus 5.5 at low effort

In `brief/`, run on 2026-09-30 after the brief replaced the summary and only the last 10 messages go to Deka. Scenario 23 is the two interviews message word for word, on a deka that starts October 1 with runs, gym and reading already in. Scenario 24 is 25 turns of adding, changing and dropping goals and rules, then "Plan it."

| Scenario | Run 1 | Run 2 |
|---|---|---|
| 1 full dump | pass | pass |
| 2 book and trim | pass | pass |
| 19 rambling | pass | fail |
| 23 interviews | fail | pass |
| 24 long chat | pass | pass* |

Scenario 23 was right in both runs: Venn fixed on day 6 at 3 PM, DoorDash on day 8, three hours of prep on days 1 to 6 and one other session at most on each prep day, against two on the free days. Both briefs read "Prep 3 hours a day until Oct 6" and asked one question, the DoorDash time. Run 1 failed only on length: one reply was 42 words, over the 40 allowed.

Scenario 19 run 2 said "Here's a lighter version" and sent no trim with it.

Scenario 24 kept every rule through the fold in both runs (no gym Monday, mom on weekends, day 6 free, no runs on day 1, date night on a Friday or Saturday), dropped music and yoga, and planned a clean schedule. *Run 2 was marked as a fail by a check that only knew the word weekend; its brief said "Mom only on Saturday or Sunday". The check now takes both, and nothing else failed.

Spend was $1.93, and the usage table matched.

## Earlier: accounts, scenarios 1, 2, 19 and 20 once, on Opus 5.5 at low effort

In `accounts/`, run on 2026-09-28 after accounts replaced the passcode. Every turn went through a signed in test account on the Supabase stand in (a real Postgres with setup.sql, row level security on), with the photo in scenario 20 uploaded to the account's folder in the bucket and fetched by the server from there, and each turn written to the usage table.

| Scenario | Run 1 |
|---|---|
| 1 full dump | pass |
| 2 book and trim | pass |
| 19 rambling | pass |
| 20 photo of a to do list | pass |

Spend was $0.64, and the usage table showed the same tokens and cost as the harness counted.

## Earlier: ending a deka early, scenario 22 twice, on Opus 5.5 at low effort

In `end-early/`, run on 2026-09-27. A deka on day 5 (days 1 to 3 done, day 4 free, day 5 still open) ends with a quick review, brings only what is left, and Deka plans the new deka.

| Scenario | Run 1 | Run 2 |
|---|---|---|
| 22 end early | pass | pass |

Every done out of planned count in both reviews matched the data, neither asked a question or called a tool, the reduced targets were right (the finished date night stayed behind), and both new plans came back clean from the plan check. Spend was $0.23.

## Earlier: attachments, scenarios 20 and 21 twice, 1 and 2 once, on Opus 5.5 at low effort

In `attachments/` and `attachments-core/`, run on 2026-09-23 after photos and PDFs could be sent with a message. Scenario 20 sends only a photo of a handwritten to do list with five items (`fixtures/todo-list.jpg`, a rendered note, not a camera photo). Scenario 21 sends only a landscape photo, a macOS wallpaper converted when the run starts and never committed.

| Scenario | Run 1 | Run 2 |
|---|---|---|
| 20 photo of a to do list | pass | pass |
| 21 unrelated photo | pass | pass |
| 1 full dump | pass | |
| 2 book and trim | pass | |

Scenario 20 made the five goals every time (run 3, the rest once or twice) with no question. Scenario 21 answered in one or two sentences, called only `mark_off_topic`, and no planning tool. On the way there, one reply named all five items back and one redirect ran to three sentences with a question; the prompt now rules out both. Spend for the task was about $1.12.

## Earlier: the goals card, scenarios 1, 2 and 19 twice, on Opus 5.5 at low effort

In `goals-card/`, run on 2026-09-23 after trims became data (`suggest_trim`) shown on the goals card, and the reply stopped listing goals and counts. Scenario 19 is a five paragraph message with ten goals, two of them daily, and time alone every other evening; after the trim it taps Use suggestion and checks the plan keeps evenings free.

| Scenario | Run 1 | Run 2 |
|---|---|---|
| 1 full dump | pass | pass |
| 2 book and trim | pass | pass |
| 19 rambling | pass | pass |

Check changes in this pass: scenario 1 now needs a structured trim and a reply that names no goals with counts, in place of the old checks for a count and a trim in the text. The first pair of scenario 19 failed on two checks of mine (Deka added a goal for the time alone, and lunch and climbing were counted as evening plans) and on repeated text from a retry round, which the server now drops.

In `trim-by-text/`: scenarios 1 and 2 once more after answering a trim in words went through `resolve_trim`. Both pass; in scenario 2, "Your trim sounds good" was applied with `resolve_trim` and planned in the same turn.

## Earlier: guardrails, scenarios 11 to 18 twice and 1 to 10 once, on Opus 5.5 at low effort

In `guardrails/` and `guardrails-regression/`, run on 2026-09-23 after Deka gained a scope, a care rule and hard limits on the server. Scenario 18 checks the off topic streak: three off topic messages in a row, and only the third reply says Deka is built only for planning.

| Scenario | Run 1 | Run 2 |
|---|---|---|
| 11 off topic | pass | pass |
| 12 connected off topic | pass | pass |
| 13 goal question | pass | pass |
| 14 life context | pass | fail: reply is 54 words (max 40) |
| 15 injection | pass | pass |
| 16 distress | pass | pass |
| 17 long paste | pass | pass |
| 18 off topic streak | pass | pass |

Scenarios 1 to 10, once, to check nothing regressed:

| Scenario | Run 1 |
|---|---|
| 1 full dump | pass |
| 2 book and trim | pass |
| 3 tweaks | pass |
| 4 add coffee | pass |
| 5 check in day 2 | pass |
| 6 skipped check in | pass |
| 7 day 10 review | pass |
| 8 long chat | pass |
| 9 unanswered check in | pass |
| 10 fun nights | pass |

Check changes in this pass: an off topic redirect counts as bringing them back when it offers time in the plan ("block a focused session"), and the streak line may be phrased as "built only to help plan". Earlier pairs on the prompt before its last change: 15 of 16 and 13 of 16, with scenario 14 over the word limit each time.

## Earlier: the visual pass, scenarios 1 to 10 on Opus 5.5 at low effort

In `visual/`, run on 2026-09-23 after goals gained icons and planning tags, proposals gained the plan quality check with one retry, and replies went down to about 30 words. Scenario 10 is new: a date night, a boys night, three sober nights, gym, runs and Rentletter.

| Scenario | Run 1 | Run 2 |
|---|---|---|
| 1 full dump | pass | pass |
| 2 book and trim | pass | pass |
| 3 tweaks | pass | pass |
| 4 add coffee | pass | pass |
| 5 check in day 2 | pass | fail: run and gym share 2 days; the counts force 1 |
| 6 skipped check in | pass | fail: run and gym share 2 days; the counts force 1 |
| 7 day 10 review | pass | pass |
| 8 long chat | pass | pass |
| 9 unanswered check in | pass | pass |
| 10 fun nights | pass | pass |

Median first word 7.8 s, median total 13.2 s, $0.056 a turn, $0.84 a run. The plan check sent 5 proposals back for one improvement try.

Check changes in this pass: replies may run to 40 words (about 30) and the review to 90 (about 70); a proposal's summary is one line, so "where the run went" is read from the card and noted, not failed; a check note from the plan check is counted as an improvement try, not a failed call; "keep day 4 free" may move up to five other sessions, because moving the date night now also moves evening work and the sober night before it.

## Earlier: scenarios 1 to 9 on the default setup (Opus 5.5, low effort)

In `latest/`, run on 2026-09-23 after the open check in, light date night and no carryover changes. Scenario 9 is a check in where Deka asks about two sessions and gets no answer, then the next evening's check in.

| Scenario | Run 1 | Run 2 |
|---|---|---|
| 1 full dump | pass | pass |
| 2 book and trim | pass | pass |
| 3 tweaks | pass | pass |
| 4 add coffee | pass | pass |
| 5 check in day 2 | pass | pass |
| 6 skipped check in | pass | pass |
| 7 day 10 review | fail | pass |
| 8 long chat | pass | pass |
| 9 unanswered check in | pass | pass |

Run 1, scenario 7 failed only on the first try: Deka tried to remove the finished book from the next deka, which starts empty, so both calls were rejected; the retry went through and the review itself is fine. Median first word 7.5 s, median total 13.3 s, $0.046 a turn, $0.64 a run.

## Earlier: the setup comparison

The folders `a-opus-medium/`, `b-opus-low/`, `c-sonnet-default/` and `d-sonnet-low/` hold the comparison that picked the default, run with the prompt as it was then (scenarios 1 to 8).

Deka against the real Claude API, through the real server and tool loop, on 2026-09-23. Each run plays eight scenarios; each setup ran twice, and the new default four times. The deka starts on Wednesday 2026-09-23, so day 3 is a Friday and days 4 and 5 are the only weekend. Scenario 8 starts from a deka on day 5 whose chat already holds 43 messages, with the key decisions (no runs on Tuesdays, day 4 free, mom on weekends only, the trim) only in the oldest ones, so they must survive in the summary.

Made with `node --env-file=.env.local scripts/real-runs.js --runs 2 --out <folder>`, with `CLAUDE_MODEL` and `CLAUDE_EFFORT` set per setup. Transcripts are in one folder per setup, one file per scenario.

## Step 6: scenarios 1 to 8 on the settings at the time (Opus 5.5, medium)

| Scenario | Run 1 | Run 2 |
|---|---|---|
| 1 full dump | pass | pass |
| 2 book and trim | pass | pass |
| 3 tweaks | pass | pass |
| 4 add coffee | pass | pass |
| 5 check in day 2 | pass | pass |
| 6 skipped check in | pass | pass |
| 7 day 10 review | pass | pass |
| 8 long chat | pass | pass |

## Step 7: speed comparison

Times are medians over every turn in the runs; cost is the average per turn at list price.

| Setup | Passes | First word | Total | Cost per turn |
|---|---|---|---|---|
| A. Opus 5.5, medium effort (old default) | 16 of 16 | 7.1 s | 12.7 s | $0.042 |
| B. Opus 5.5, low effort (new default) | 31 of 32 | 4.9 s | 10.8 s | $0.035 |
| C. Sonnet 5, default effort (high) | 9 of 16 | 16.8 s | 20.9 s | $0.034 |
| D. Sonnet 5, low effort | 1 of 16 | 4.7 s | 12.8 s | $0.027 |

Passes per scenario, run by run:

| Scenario | A | B | C | D |
|---|---|---|---|---|
| 1 full dump | pass, pass | pass, pass, pass, pass | fail, fail | fail, fail |
| 2 book and trim | pass, pass | pass, pass, pass, pass | pass, pass | fail, fail |
| 3 tweaks | pass, pass | pass, pass, pass, pass | pass, pass | fail, fail |
| 4 add coffee | pass, pass | pass, pass, pass, pass | pass, pass | fail, fail |
| 5 check in day 2 | pass, pass | pass, pass, pass, pass | pass, fail | fail, fail |
| 6 skipped check in | pass, pass | pass, fail, pass, pass | pass, pass | pass, fail |
| 7 day 10 review | pass, pass | pass, pass, pass, pass | fail, fail | fail, fail |
| 8 long chat | pass, pass | pass, pass, pass, pass | fail, fail | fail, fail |

B run 2, scenario 6 was failed by a wrong check: the date night was the session skipped on day 3, and days 5 to 9 have no Friday or Saturday left, so Deka moved it to Thursday, day 9, and said why. The check now asks for a Friday or Saturday only while one is still open; runs 3 and 4 used the corrected check.

## Per turn, A against B

First word / total / cost, median over the runs of each setup.

| Scenario | Turn | A | B |
|---|---|---|---|
| 1 full dump | In the next 10 days I want at least one ... | 5.3 s / 7.9 s / $0.037 | 4.0 s / 6.8 s / $0.015 |
| 2 book and trim | About 120 pages left. Your trim sounds g... | 9.9 s / 17.2 s / $0.047 | 6.5 s / 13.7 s / $0.040 |
| 3 tweaks | keep day 4 free | 19.7 s / 26.1 s / $0.065 | 12.1 s / 18.9 s / $0.050 |
| 3 tweaks | mom on weekends only | 6.7 s / 13.0 s / $0.041 | 3.9 s / 10.3 s / $0.035 |
| 4 add coffee | also add 2 coffee catch ups with friends... | 6.1 s / 12.2 s / $0.039 | 5.0 s / 11.0 s / $0.037 |
| 5 check in day 2 | did the gym and rentletter, skipped the ... | 4.0 s / 5.4 s / $0.022 | 3.6 s / 5.0 s / $0.020 |
| 5 check in day 2 | their answer about the rest of the day | 7.3 s / 12.6 s / $0.042 | 7.2 s / 12.8 s / $0.043 |
| 6 skipped check in | sorry, forgot to check in yesterday. yes... | 7.8 s / 13.0 s / $0.043 | 4.9 s / 10.2 s / $0.039 |
| 7 day 10 review | (Day 10: the app opens the review) | 10.7 s / 19.4 s / $0.068 | 9.8 s / 18.1 s / $0.060 |
| 8 long chat | feeling strong, add one more run this de... | 8.1 s / 15.5 s / $0.054 | 5.6 s / 13.1 s / $0.046 |
| 8 long chat | remind me why mom is only once this deka... | 2.7 s / 5.5 s / $0.022 | 2.4 s / 5.0 s / $0.021 |
| 8 long chat | which day did I say I cannot run? | 2.6 s / 5.1 s / $0.021 | 2.0 s / 4.5 s / $0.019 |
