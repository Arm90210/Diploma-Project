# Mathematical methods, results and limitations

This document defines every model MusicSphere uses and gives a worked example for each. It reports what the models achieve on the synthetic dataset and states what that does and does not show. Everything described here is implemented, tested and used by the running application.

Each worked example was recomputed with the project's own functions (the code that serves the app), not by hand. The numbers in the results sections come from the three evaluation reports, which any machine regenerates identically from a fixed seed (section 10):
- [EVALUATION-PULSE.md](EVALUATION-PULSE.md);
- [EVALUATION-RECOMMENDATIONS.md](EVALUATION-RECOMMENDATIONS.md);
- [EVALUATION-COMMUNITIES.md](EVALUATION-COMMUNITIES.md).

How the models fit into the system: [DIAGRAMS.md](DIAGRAMS.md), Figures 5–7.

| § | Question | Method | Code (`apps/api/src/modules/`) |
| --- | --- | --- | --- |
| 1 | Which plays count as a listen? | Policy `listen-v1`: credited time from sequenced heartbeats | `listening/policy.ts` |
| 2 | What might this person like next? | Genre taste vectors, cosine nearest neighbours, popularity fallback | `recommend/model.ts` |
| 3 | How does my taste compare with everyone's? | Genre shares and total variation | `listening/stats.ts` |
| 4 | How do countries differ in taste? | Genre distributions per country, total variation distance | `analytics/math.ts`, `analytics/pulse.ts` |
| 5 | Which tracks are genuinely trending? | Trend score: smoothed growth and engagement, percentile ranks, audience shrinkage | `analytics/math.ts` |
| 6 | Which communities suit this person? | Weighted match of genre cosine, artist Jaccard and friends | `discovery/signals.ts`, `discovery/match.ts` |
| 7 | Is a community changing, or just gaining people? | Community Pulse: membership windows, genre shift, members who stayed | `analytics/community-pulse.ts` |

## 0. Notation and shared rules

- A **counted listen** is an event `e = (u, t, τ)`: person `u` played track `t`, counted at server time `τ`. Only events produced by section 1 enter any model.
- Every event, person, track and community is tagged **REAL** or **SYNTHETIC**. Every query selects exactly one; the two are never mixed.
- Times are UTC. Windows are half-open, `[start, end)`. "The last 7 days" means the 7 complete UTC days before the most recent UTC midnight.
- **Genre allocation.** A track `t` with genre set `G(t)` gives `a(t, g) = 1/|G(t)|` to each of its genres, so a two-genre track does not count twice. Tracks without a genre are left out of genre statistics and reported separately.
- **Daily cap.** Before any genre statistic, at most 3 events per person, track and UTC day are kept (the earliest). One heavy listener on repeat therefore cannot dominate.
- **Privacy threshold.** Any group of fewer than **10** distinct people is hidden (section 8).

## 1. Qualified listens: policy `listen-v1`

All later models consume counted listens, so their definition comes first.

**Definition.** The server issues a playback session for one person and one track, of duration `D`. While the track plays, the browser sends heartbeats `(s_i, p_i, π_i)`: a sequence number, the media position in milliseconds and whether it is playing. The server stamps each heartbeat with its own time `τ_i`.

A heartbeat with `s_i ≤ s_{i−1}` is ignored, which makes retries harmless. For consecutive accepted heartbeats, let `Δτ = τ_i − τ_{i−1}` be the wall time and `Δp = p_i − p_{i−1}` the media advance. The credited time is

```text
c_i = min(Δp, C)   if π_{i−1} is true (it was playing) and 0 ≤ Δp ≤ Δτ + ε
c_i = 0            otherwise
```

with tolerance `ε = 2 s` and cap `C = 60 s`. Each credited interval `[p_{i−1}, p_{i−1} + c_i)` is merged into a set `I` of disjoint intervals of the track.

- **Accepted time:** `A = Σ c_i`.
- **Completion:** `|I| / D`, the share of the track actually covered.
- **Qualification:** the session *qualifies* when `A ≥ min(30 s, D/2)`.
- **Counting:** a qualifying session becomes one `ListeningEvent`, unless the same person has a counted listen of the same track in the previous **30 minutes**.

**Worked example.** A 24-second demo track (threshold `min(30, 12) = 12 s`). The listener plays from 0 s, pauses at 10 s for ten seconds, resumes, jumps ahead to 20 s and plays to the end. Then the browser retries the last heartbeat.

| Heartbeat | Server time | Position | Playing | Credited | Why |
| --- | --- | --- | --- | --- | --- |
| 1 | 0 s | 0 s | yes | 0 | First heartbeat |
| 2 | 10 s | 10 s | no (paused) | 10 s | Was playing, advanced 10 s in 10 s |
| 3 | 20 s | 10 s | yes | 0 | Was paused |
| 4 | 21 s | 20 s | yes | 0 | Advanced 10 s in 1 s: a seek |
| 5 | 25 s | 24 s | yes | 4 s | Advanced 4 s in 4 s |
| 5 (retry) | 26 s | 24 s | yes | — | Same sequence number: ignored |

`A = 14 s ≥ 12 s`, so the session counts. Completion is `(10 + 4)/24 = 0.58`, because the skipped 10–20 s stretch is not covered.

**Properties.**
- Each interval earns at most `Δτ + ε`, so a session never earns more than its wall time plus 2 s per heartbeat. With 10-second heartbeats that is at most 20 % above real time, and never more than 60 s per heartbeat.
- Pauses, seeks in either direction and "faster than real time" claims earn nothing.
- Completion uses unique coverage: seeking to the end is not completion, and replays do not raise it.

**Limitations.**
- The server cannot know that audio really played. A modified client can report plausible positions. The rules bound inflation by real time, sequence numbers and the cooldown; they do not prove authenticity.
- Up to one heartbeat interval (about 10 s) is lost when a track is switched mid-play.
- The 30-second and 30-minute values are design choices, not measured optima.

## 2. Genre taste and cosine recommendations

**Taste vector.** For person `u` and genre `g`, over the person's capped counted listens in a history window:

```text
v[u, g] = Σ_e a(track(e), g)
```

**Similarity.** `sim(u, w) = (v[u] · v[w]) / (‖v[u]‖ ‖v[w]‖)`, and 0 when either vector is zero. Since vectors are nonnegative, `sim ∈ [0, 1]`. It is scale-invariant: `sim(u, λw) = sim(u, w)` for `λ > 0`. So it compares the *proportions* of taste, not how much someone listens. For example, `(3, 4)` and `(4, 3)` give `24/25 = 0.96`.

**Neighbour score.** Take the `k` people most similar to `u`, using only positive similarities (ties broken by ID). This set is `N(u)`. For a track `t` that `u` has not heard:

```text
score(u, t) = Σ_{w ∈ N(u)} sim(u, w) · [w heard t]  /  Σ_{w ∈ N(u)} sim(u, w)
```

The score lies in `[0, 1]`: the similarity-weighted share of neighbours who listened to `t`. Ties are broken by the number of distinct listeners, then by track ID, so results are deterministic.

**Fallback.** If there are too few useful neighbours, or no personal candidates, the list is the most popular unheard tracks by distinct listeners. Popularity is also the evaluation's baseline.

**Worked example.** Four listeners and the genres Jazz and Rock. Track `z` is both Jazz and Rock.

| Person | Counted listens | Vector (Jazz, Rock) | sim with u |
| --- | --- | --- | --- |
| u | 3 Jazz tracks, 1 Rock | (3, 1) | — |
| w₁ | 7 Jazz plays, 3 Rock plays, including tracks x, y, r₂ | (7, 3) | 24/√580 = 0.9965 |
| w₂ | 2 Jazz tracks including x, 1 Rock, and z | (2.5, 1.5) | 9/√85 = 0.9762 |
| w₃ | only Pop | Pop 5 | 0, not a neighbour |

Track `z` contributes ½ to each genre of w₂. The denominator is `0.9965 + 0.9762 = 1.9727`. Scores for `u`:
- `x` = 1.000 (both neighbours heard it);
- `y` and `r₂` = 0.505 (w₁ only);
- `z` = 0.495 (w₂ only).

**Settings.**

| Setting | Live app | Evaluation |
| --- | --- | --- |
| History | the last 180 days of REAL listens | chronological 70 / 10 / 20 % split |
| Neighbours `k` | 20 (the specified default) | 5, 10, 20 or 40, chosen on validation: 40 |
| Minimum neighbours for personal results | **5**, so that one person's listening cannot be inferred from the list | 1 |
| List length | 10 | 10 |

The live app keeps `k = 20`. On validation the gap between 20 and 40 is small (NDCG@10 0.405 against 0.413), and 20 is the value specified before the evaluation.

**Results** (test period, scored once; 850 listeners; [EVALUATION-RECOMMENDATIONS.md](EVALUATION-RECOMMENDATIONS.md)):

| Method | Precision@10 | Recall@10 | NDCG@10 |
| --- | --- | --- | --- |
| Cosine neighbours (k = 40) | **0.162** | **0.571** | **0.409** |
| Popularity baseline | 0.125 | 0.445 | 0.294 |
| Difference, 95 % paired bootstrap interval | [0.031, 0.043] | [0.103, 0.149] | [0.095, 0.133] |

The method beats popularity on every metric, and no interval contains zero.

Metric definitions:
- Precision@10 always divides by 10.
- Recall divides by the person's relevant tracks: those they listened to in the test period and had not heard in training.
- NDCG uses binary relevance.
- The bootstrap resamples people 1 000 times with a fixed seed.

**Limitations.**
- The generator *plants* genre preferences, so a genre-based method has a structural advantage. A real catalogue with richer taste would be a harder test.
- The catalogue has only 36 tracks, and people have already heard many of them, so recall is high for both methods.
- Every synthetic listener is active from the first week, so cold start is covered by unit tests, not by the evaluation.
- Relevance is listening only, without ratings. The result comes from one seed: the interval reflects sampling of people, not generator randomness.

## 3. Personal statistics

The profile shows a person's genre shares `v[u, g] / Σ_h v[u, h]` over the last 7 days, the last 30 days or all time. It also shows how close those shares are to everyone else's, as `1 − TV(p_u, p_others)`, with TV from section 4. This uses the identity

```text
1 − TV(p, q) = Σ_g min(p[g], q[g])
```

So the number is literally *the share of listening the two have in common*. It is shown only when at least 10 other people listened in the same window.

## 4. Countries' genre distributions

**Distribution.** For a country `r`, with capped events from people who chose to share their country:

```text
p[r, g] = count[r, g] / Σ_h count[r, h],   count[r, g] = Σ_e a(track(e), g)
```

**Distance.** Total variation, `TV(p, q) = ½ Σ_g |p[g] − q[g]|`.
- `TV ∈ [0, 1]`: 0 for identical distributions, 1 for disjoint ones.
- It is a metric, so the map can colour countries by distance from a selected one.
- It equals the largest difference in share that any *set* of genres can have between the two: `max_S |p(S) − q(S)|`.

Example: `(Jazz 0.5, Rock 0.3, Pop 0.2)` against `(0.2, 0.3, 0.5)` gives `TV = ½(0.3 + 0 + 0.3) = 0.3`, and the overlap is `0.2 + 0.3 + 0.2 = 0.7`.

**Results** (current week, 17 synthetic countries; [EVALUATION-PULSE.md](EVALUATION-PULSE.md) §4):
- Estimated and planted distances between countries correlate at **0.905** over all 136 pairs.
- Each country's distance from its planted taste ranges from 0.026 (Japan, 62 listeners) to 0.154 (Armenia, 35 listeners), and 0.192 for Iceland's 8 listeners, which the app hides. Smaller countries are noisier, as expected.
- A bootstrap over *people*, not individual listens (a person's listens are not independent), puts the sampling noise for most countries at about 0.03–0.06 TV (median).

**Limitations.**
- The shares are *listen-weighted*, so active people count more.
- The planted country tastes are random draws, not claims about real countries.
- Country is self-declared, by choice, and at country level only. People who do not share a country are absent, so a country's figures describe the people who chose to share.
- No significance test is offered: repeated listens by one person are not an independent sample.

## 5. Trend score

Two adjacent complete 7-day windows: previous and current. For each track:
- `U₀` and `U₁` are the distinct listeners in the previous and current windows;
- "likers" and "repeaters" are those current listeners who liked the track, or counted two or more sessions of it, within the current window.

Only tracks with `U₁ ≥ 20` are eligible.

```text
growth          g = (U₁ − U₀) / (U₀ + 20)
like rate         = likers / U₁
repeat rate       = repeaters / U₁
trend(t)          = 100 · U₁/(U₁ + 50) · Σ_j w_j · percentile_j(t)
```

- **Weights** are declared, not learned: growth 0.55, like rate 0.20, playlist-add rate 0.15, repeat rate 0.10. The playlist-add signal is not available (see Limitations), so its weight is dropped and the others are renormalized to **0.647, 0.235, 0.118**.
- **`percentile_j`** is the empirical percentile rank of signal `j` among eligible tracks, `(average rank − 1)/(n − 1)`, with ties sharing their average rank. It puts signals in different units on one scale, `[0, 1]`, and ignores extreme magnitudes.
- **`U₁/(U₁ + 50)`** shrinks the score of small audiences: ½ at 50 listeners, about 0.8 at 200.
- **`+ 20`** in the growth denominator stops a jump from 2 to 10 listeners from looking like +400 %. A track with `U₀ = 0` is labelled a *new entry*, not given infinite growth.

So `0 ≤ trend < 100`. The score is *relative*: adding or removing a track changes everyone's percentiles.

**Worked example.** Four tracks this week; T4 has 12 listeners, so it is not eligible.

| Track | U₀ → U₁ | g | Like rate | Repeat rate | Percentiles (g, like, repeat) | U₁/(U₁+50) | Score |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | 20 → 60 | 1.000 | 0.10 | 0.30 | 1, ½, ½ | 0.545 | **44.9** |
| T2 | 200 → 210 | 0.045 | 0.20 | 0.40 | 0, 1, 1 | 0.808 | 28.5 |
| T3 | 5 → 25 | 0.800 | 0.04 | 0.08 | ½, 0, 0 | 0.333 | 10.8 |
| T4 | 0 → 12 | — | — | — | — | — | not eligible |

T3 has the largest raw growth (+400 %) yet ranks last: small audience, little engagement. T2 is large and well liked but barely growing. T1 grows strongly *and* keeps its listeners.

**Results** (synthetic; [EVALUATION-PULSE.md](EVALUATION-PULSE.md) §1–3). The generator plants three kinds of track:
- three *breakout* tracks, whose listening rises ×3.6 from 2 November and ×3.6 again from 9 November;
- a *one-day spike* on 13 November;
- a *tiny-audience* track with large relative growth.

| Ranking | Precision@3 (breakouts in the top 3) | Spike's rank | Tiny track's rank |
| --- | --- | --- | --- |
| **Trend score** | **1.00** | 7 | not eligible |
| Raw growth `(U₁ − U₀)/U₀` | 0.33 | 2 | 1 |
| Popularity `U₁` | 0.33 | 1 | 36 |

- **Sensitivity:** Precision@3 stays at 1.00 for a growth weight of 0.4, 0.55 or 0.7 and a threshold of 10, 20 or 40 listeners. A higher growth weight pulls the spike up, to rank 4 at most.
- **Detection:** two of the three breakouts reach the top 3 in the window ending 11 November, two days into the second rise; all three do from 14 November.
- **False alarms:** the spike was never in the top 3, on any day.

**Limitations.**
- The playlist-add signal is omitted. `PlaylistTrack.addedAt` records when a track *currently* in a playlist was added, but removing it deletes the row. So the additions within a past window cannot be reconstructed, and an incomplete count would bias the signal.
- The weights are transparent hypotheses, not fitted values.
- Precision@3 with three planted breakouts is coarse.
- On real data, the honest test is whether the score predicts *next* week's listener growth. It needs real data, and an association would still not be causation.

## 6. Community matching

For person `u` and community `c`, each signal lies in `[0, 1]` or is *unavailable*:
- **S, genre similarity:** cosine between `v[u]` and the community's centroid. The centroid is the average of its eligible members' *normalized* genre vectors, so every member weighs the same. `u` is left out of the centroid (leave-one-out). With fewer than 10 other eligible members there is no centroid.
- **A, artists:** Jaccard overlap `|X ∩ Y| / |X ∪ Y|` of `u`'s top 10 artists and the community's top 10. It is unavailable if `u` has no artist history. Example: `{a, b, c}` against `{b, c, d, e}` gives `2/5 = 0.4`.
- **F, friends:** the share of `u`'s friends (mutual follows, no block either way) who are members. It is unavailable if `u` has no eligible friends.

```text
C(u, c) = (Σ_{available j} w_j · signal_j) / (Σ_{available j} w_j),    w = (S 0.60, A 0.25, F 0.15)
```

Examples:
- All three available, `S = 0.8`, `A = 0.25`, `F = 0.5`: `C = 0.48 + 0.0625 + 0.075 = 0.6175`.
- Without artists, `S = 0.8`, `F = 1`: `C = (0.6·0.8 + 0.15·1)/0.75 = 0.84`.

A personal match needs `S` or `A`, since friends alone say nothing about a community's music. The fallbacks are labelled on screen:
- **metadata:** a genre or artist community without a centroid uses the cosine between `v[u]` and that single genre, `v[u, g]/‖v[u]‖`;
- **popular:** by member count, when nothing personal is known.

The friend signal is shown only as "some of your friends are members", never as who or how many. Only people who opted in ("take part in community suggestions and trends") contribute to others' aggregates.

**Results** (weekly cutoffs: weeks 3–5 for validation, weeks 6–8 for the test, 140 test joins; [EVALUATION-COMMUNITIES.md](EVALUATION-COMMUNITIES.md) §1). Every feature is computed as of the cutoff from the membership *history*, so nothing from the future leaks in.

| Method | NDCG@3 |
| --- | --- |
| **Default score 0.60 / 0.25 / 0.15** | **0.598** |
| Genre cosine only | 0.611 |
| Popularity (member count) | 0.226 |

- **Against popularity:** the difference is 0.372, interval [0.295, 0.449].
- **Against genre cosine alone:** the difference is −0.014, interval [−0.031, 0.002]: genre similarity carries the result. Artists add nothing, because the synthetic catalogue has one artist. Friends add nothing measurable, because the generator's follows depend on country and taste, not on communities.
- **The app keeps the declared weights.** Tuning on validation picks 0.60 / 0.35 / 0.05, a change that is not significant and that this data cannot justify.
- **With only 10 % of people opting in:** NDCG@3 is 0.453, still double the popularity baseline.

**Limitations.**
- The artist weight cannot be estimated from this data.
- A join is a proxy for a good suggestion; it does not show the person stayed or enjoyed the community.
- `100 · C` is a match score, not a calibrated probability.

## 7. Community Pulse

For a community, two adjacent 7-day windows. A listen counts for the community only if, at that moment, its listener was a member (half-open membership periods `[joinedAt, leftAt)`) and had opted in.
- **Membership:** members at the end of each week, and how many joined and left.
- **Listening:** distinct listeners and genre shares each week. The change between the weeks is `TV(p_previous, p_current)`.
- **Members who stayed:** people with one membership period covering both weeks. Comparing their genre shift with everyone's separates *new members* from *changed taste*.
- **Trending tracks:** the section 5 score inside the cohort, still needing 20 current listeners.

Two privacy rules apply:
- **Suppression:** under 10 eligible listeners this week, nothing about listening is returned.
- **Complement rule:** the stayed cohort's figures are shown only if both it and the rest of the week's listeners are either 0 or at least 10. Otherwise subtracting one from the all-members figures would reveal a group of 1–9. Their single TV shift is always shown when both weeks have 10 or more, because one distance cannot be subtracted back into anyone's listening.

**Results** ([EVALUATION-COMMUNITIES.md](EVALUATION-COMMUNITIES.md) §2–3). The generator plants a newcomer wave: the Jazz community goes from 50 to 112 members in one week.
- That community-week ranks **first of 36** by membership growth. It is the only one with both growth and a newcomer share of at least 50 %.
- The members who stayed keep a higher Jazz share than the community as a whole, 33 % against 28 %: the newcomers, who have any taste, dilute it. So the panel attributes the change to new members, not to changed taste.
- Weekly churn is 1.6–4.5 %. Because a few people join or leave every week, the complement rule hides at least one week of the stayed cohort's figures in 26 of 36 community-weeks. The single shift is still shown in all 36.
- A community × country view under the same rules would show only 45 of 649 cells (6.9 %). **So no such view is built.**

**Limitations.**
- One listen can count in several communities, so community figures are never summed into a platform total.
- Membership says nothing about where people live.
- The wave also makes a steady Jazz track "trend", from 19 to 43 listeners. The members-who-stayed panel exists to expose exactly this.

## 8. Privacy and reliability thresholds

| Rule | Where | Value |
| --- | --- | --- |
| Minimum distinct people in any shown group | Music Pulse countries, daily counts, comparisons; track audience; personal "you vs everyone"; Community Pulse; community centroids | 10 |
| Minimum current listeners for a trend score | Music Pulse, Community Pulse | 20 |
| Minimum similar listeners for personal recommendations | For you | 5 |
| Complementary slices | Community Pulse members who stayed | both sides 0 or ≥ 10 |
| Counted events per person, track and day | all genre statistics | 3 |
| Replay cooldown | counting | 30 min |

These are a university project's safeguards against revealing small groups. They are **not** a formal guarantee such as differential privacy. Country is used only with explicit consent. Withdrawing consent removes it from the person's past listens too.

## 9. Summary of results

| Question | Result on `synthetic-v3` | Baseline |
| --- | --- | --- |
| Finds the planted breakouts? | Precision@3 **1.00** | raw growth 0.33, popularity 0.33 |
| Ignores a one-day spike? | Never in the top 3 on any day; rank 7 | popularity ranks it 1st |
| Recovers country differences? | Correlation **0.905** with the planted distances | — |
| Recommends what people go on to play? | NDCG@10 **0.409**, interval of the gain [0.095, 0.133] | popularity 0.294 |
| Suggests communities people go on to join? | NDCG@3 **0.598**, interval of the gain [0.295, 0.449] | member count 0.226 |
| Tells new members from changed taste? | The newcomer wave ranks 1st of 36 by growth; members who stayed keep a higher Jazz share (33 % vs 28 %) | — |

**Threats to validity**, which apply to every row:
1. **Circularity.** The generator plants the very patterns the models look for (genre taste, breakouts). The results show the implementation recovers known structure, not that real listeners behave this way.
2. **One seed.** Intervals reflect resampling of people, not variation between generated worlds.
3. **Small catalogue and community set.** 36 tracks, one artist, 8 communities: some signals (artists, friends) cannot show their value here.
4. **Declared parameters.** Weights, thresholds and windows are documented design choices. Only the neighbour count was tuned, and only on validation data.
5. **No real-user data.** With few real users, "Our platform" correctly shows "not enough listeners". Claims about real behaviour would need a real, consented dataset and the same protocols.

## 10. Reproducing every number

| Command | Output | Needs the database |
| --- | --- | --- |
| `npm run pulse:evaluate` | [EVALUATION-PULSE.md](EVALUATION-PULSE.md) | no |
| `npm run recommend:evaluate` | [EVALUATION-RECOMMENDATIONS.md](EVALUATION-RECOMMENDATIONS.md) | no |
| `npm run communities:evaluate` | [EVALUATION-COMMUNITIES.md](EVALUATION-COMMUNITIES.md) | no |
| `npm run db:synthetic` | The same dataset in PostgreSQL, tagged `SYNTHETIC`, for the demonstration | yes |
| `npm test` | Unit tests for every formula above, including hand-worked fixtures, zero vectors, ties, empty and suppressed groups, and UTC boundaries | no |

The fixed inputs:
- **Generator:** `synthetic-v3`, seed 20261117, reference date 2026-11-16 (exclusive), 56 days.
- **Dataset:** 908 listeners in 17 countries, 36 tracks, 52 126 counted listens, 8 communities.

The reports state their parameters and sample sizes. A test pins a hash of the listening data, so a change to the generator cannot pass unnoticed. The community design behind sections 6–7 is in [COMMUNITIES.md](COMMUNITIES.md).
