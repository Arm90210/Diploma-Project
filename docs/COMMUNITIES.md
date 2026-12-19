# MusicSphere: communities and social discovery

Adopted concept, 2026-11-14. The Armenian diploma title remains unchanged. This document began as the specification; the notes marked **Implemented** and **Evaluated** record what was built (Phases 3b and 6b, finished 2026-12-19) and where it differs. The planned `CommunityPlaylist`, private communities and live group listening were not built.

## Delivery scope

The first working social version includes profiles, following, public user-created/artist/genre communities, membership, text posts with optional track links, one level of replies, one reaction per user/post, and basic owner moderation. Friends means mutual following, computed from follow edges; there is no separate friend-request system initially. Private communities, regional community categories, deeper threads, pinned posts and shared community playlists follow after membership and visibility rules are tested. Live group listening and forecasting remain future work.

The diploma release still requires geographic analysis, trend detection and evaluated song recommendations. Community Discovery and Community Pulse are high-priority extensions using the same qualified listening dataset. Artist dashboards and displayed friend compatibility are optional. Adding communities increases the schedule: reserve 5–8 focused days for basic communities and 4–6 for discovery/pulse beyond the original estimates, plus learning and evaluation time.

## Planned entities and rules

Add these through new migrations in their implementation phases; do not rewrite the initial migration.

| Entity | Relationships and constraints |
| --- | --- |
| UserFollow | Composite key follower/followed, no self-follow, timestamp, reverse index |
| UserBlock | Composite blocker/blocked key, no self-block; overrides follow, feed and discovery visibility |
| Community | Unique slug, name, description, owner, type, optional artist or genre target, visibility, data origin |
| CommunityMember | Unique community/user pair, role OWNER/MODERATOR/MEMBER, status and join time; index by user |
| MembershipPeriod | User/community, joinedAt and optional leftAt; preserve nonoverlapping periods for historical analytics |
| CommunityPost | Community, author, bounded text, optional track, timestamps, moderation/deletion state |
| PostComment | Post, author, optional parent, bounded text; parent must belong to same post; initially one reply level |
| PostReaction | Unique user/post pair, reaction type and timestamp |
| CommunityPlaylist | Unique community/playlist link; linked playlist must be visible to its audience |

Require an artist target for artist communities and a genre target for genre communities. Do not imply an artist community is officially endorsed. Enforce one owner matching the owner membership in a transaction; transfer ownership before the owner leaves. Membership changes and period updates are transactional. Index posts by community/createdAt and comments by post/createdAt. Retain SYNTHETIC/REAL isolation across communities, membership and interactions.

Members may post; authors may edit/delete their content; moderators may remove content and manage ordinary members; only owners may assign moderators or transfer ownership. Add reporting, rate limits and blocking to the social release. Test unauthorized writes, cross-community comment parents, duplicate joins/reactions, owner departure and deleted content access. Private communities later require authorization on every content, search, feed, playlist and aggregate endpoint, including counts.

Feed entries include public reviews, published playlists and community posts that the viewer can access. (Implemented so far: community posts, shared likes and, since step 3.4, public reviews; public playlists are listed on profiles but are not feed entries yet.) Likes are included only when the author opts into sharing them. Listening activity sharing is a separate default-off setting. Public taste comparisons and discovery participation also require an explicit setting; permitting personal recommendations does not automatically publish a taste profile.

## Community Discovery model

Reuse the capped, fractional genre vectors from MATHEMATICS.md. Normalize each eligible member's nonzero genre vector to sum to one, then average those vectors into the community vector. This gives each member equal weight. Exclude the candidate user from the centroid and all other aggregate features. Only consenting members and qualified training-window events contribute; require at least 10 eligible members. Small communities use declared artist/genre metadata as a clearly labeled fallback.

For user u and community c:

`C(u,c) = 0.60*S(u,c) + 0.25*A(u,c) + 0.15*F(u,c)`

- S: cosine similarity between the user vector and community centroid.
- A: Jaccard overlap of the user's top 10 artists and the community's top 10 artists. Community artist preferences average normalized per-member preferences; deterministic ID ordering breaks ties. Empty union means unavailable.
- F: number of the user's visible, unblocked mutual friends in the community divided by all eligible visible mutual friends. No eligible friends means unavailable.

All available components are in [0,1]. Renormalize weights over available components and show the components used. If no reliable component exists, use a labeled popularity or metadata fallback. Exclude communities already joined, banned communities and inaccessible private communities. Never reveal hidden friendships or membership via explanations. `100*C` is a match score, not a calibrated probability of enjoying a community. The illustrative 87% in the proposal is not a measured result.

**Implemented signals (step 6b.1, `src/modules/discovery/signals.ts`).** A pure function of a cutoff time: listens strictly before it; membership periods with `joinedAt ≤ t < leftAt`; follows and blocks made at or before it. So an evaluation can build every feature at its training cutoff. S, A and F follow the definitions above, with these details:
- Centroids use members with genre (or artist) history who are eligible. The candidate's own normalized vector is subtracted (leave-one-out), and fewer than 10 remaining members means no centroid (S and A unavailable). The member count is still returned for explanations.
- A is unavailable when the candidate has no artist history of their own, instead of being 0.
- F counts mutual follows with no block either way whose friend is eligible; members are counted as of the cutoff.
- Eligibility is a predicate supplied by the caller (default: everyone). The schema has no discovery-participation setting yet, so a live endpoint must add one, default off, before real users' data feeds these aggregates.

On `synthetic-v3` at the cutoff one week before the reference date: each genre community's centroid peaks at its own genre, and S separates members from non-members with AUC 0.74–0.83. F separates them barely (AUC 0.50–0.57), because the generator's follows depend on country and taste, not on shared communities. The synthetic catalog has one artist, so A is constant there. Both limits should be addressed or reported before the 6b.4 evaluation.

**Implemented matching (step 6b.2, `src/modules/discovery/match.ts`).** `C` renormalizes the weights over the available signals: with S = 0.8, A unavailable and F = 1, C = (0.6·0.8 + 0.15·1)/0.75 = 0.84. A full match needs S or A, since friends alone say nothing about a community's music. Fallbacks are labelled in `basis`:
- **metadata:** for a genre or artist community without a centroid, the cosine between the user's vector and that one genre or artist, `v[g]/‖v‖`.
- **popular:** by current member count, when nothing personal is known.

Personal results are ranked by score, then member count, then slug; popular ones fill the rest of the list. Discovery participation is the `discoverable` setting, off by default. Weights are the planned defaults; tuning them on validation data is part of 6b.4.

**Evaluated (step 6b.4, `src/modules/discovery/evaluate.ts`, results in [EVALUATION-COMMUNITIES.md](EVALUATION-COMMUNITIES.md)).** On `synthetic-v3`, with a cutoff at the start of each week, weeks 3–5 for tuning and weeks 6–8 for the test (K = 3, because only 7 communities exist before the last week):
- The default score reaches NDCG@3 0.598 against 0.226 for member count. The paired bootstrap interval of the difference is [0.295, 0.449].
- Genre cosine alone does as well (0.611). The difference from the default, −0.014 [−0.031, 0.002], is within noise. Removing artists changes nothing, because the synthetic catalog has one artist. Removing friends helps slightly, because the generator's follows ignore communities.
- Tuning on validation picks 0.60 / 0.35 / 0.05, which on this data only means "less weight on friends". **The app keeps the planned defaults.** The gain is not significant, the artist weight cannot be estimated from one artist, and the friend result reflects how the generator was built, not real behaviour.
- With only 10 % of people taking part, 40 % of pairs still have a centroid. The declared-genre fallback covers 21 % of suggestions, and NDCG@3 drops to 0.453, still double the popularity baseline.
- The planted newcomer wave (60 listeners of any taste) is unpredictable by design. Without it, NDCG@3 is 0.754.

Planned protocol: compare popularity by eligible member count, genre-only cosine, and the full weighted score. Use chronological membership joins as held-out relevance; construct membership, friendship, artist and preference features as of the training cutoff. Tune weights on validation only. Report Precision@K, Recall@K, NDCG@K, coverage and sample counts. Exclude already joined communities; report cold-start and communities created after cutoff separately. A held-out join is an imperfect proxy for satisfaction; later retention/activity can be a secondary outcome. Include ablations removing artist/social terms to show whether added complexity helps.

## Community Pulse and geography

Reuse the trend model with a community cohort. Count only listening events occurring during a qualifying membership period, with appropriate analytics consent. One event can contribute to multiple communities; never sum those overlapping community counts into a platform total. Community membership does not establish the listener's geographic location.

Distinguish weekly active listeners from total members. Label growth as listener growth or membership growth with explicit equal-length windows. Community growth can reflect new members rather than changing tastes: show a secondary comparison among members present throughout both windows, with its own minimum sample threshold.

Require at least 10 consenting distinct users in every displayed community or community-region cohort; retain the trend model's separate minimum of 20 current track listeners. Suppress small cells, denominators and complementary slices; constrain filters to reduce differencing. Private community analytics remain restricted to authorized members. Do not expose individual listens or infer location from a regional community name. Withdrawal clears attributable location data and invalidates derived aggregates under the existing privacy policy.

A statement such as 'particularly among members in Armenia' needs a defined comparison: show Armenia's listener change and rate alongside other eligible regional cohorts and the window. Otherwise use neutral counts. Do not present correlation as evidence that a community caused regional growth. New releases shared by members are post metadata, distinct from measured listening trends.

**Implemented (step 6b.3, `src/modules/analytics/community-pulse.ts`).** The windows are the last 7 complete days and the 7 before; REAL closes at today's UTC midnight and SYNTHETIC at the dataset's reference date. Membership periods are half-open, `[joinedAt, leftAt)`.
- **Membership:** members at the end of each week, and how many joined or left during the current week. Membership counts are always shown, since they are public on the community page.
- **Listening:** a listen counts only if its listener was a member at that moment and is eligible. For REAL data, eligible means the `discoverable` opt-in from 6b.2, now labelled "Take part in community suggestions and trends"; every synthetic member is eligible. Each week shows distinct listeners and genre shares, and the change is the total variation distance between the two genre mixes.
- **Suppression:** with fewer than 10 eligible listeners this week, nothing about listening is returned (`suppressed`). A previous week under 10 is hidden on its own.
- **Members who stayed:** people with one membership period covering both weeks. A week's figures for them are shown only if they are at least 10 *and* the rest of that week's listeners are either none or at least 10. Otherwise subtracting from the all-members figures would describe a group of 1–9 (`hidden: complement`). The scalar shift among them is shown whenever both weeks have at least 10 of them, because a single distance cannot be subtracted back into anyone's listening.
- **Tracks:** trending uses the Music Pulse trend score inside the cohort (at least 20 current listeners), and most-listened needs at least 10; top 5 of each.

The same listen may count in several communities, and the API never sums communities. Membership says nothing about location, so there is no community-by-region view yet. On the synthetic data, a planted newcomer wave doubles the Jazz Circle (50 → 112 members), and the members who stayed keep a higher Jazz share (33 % vs 28 %), so the panel separates new members from changed taste. The same wave makes a steady Jazz track "trend" (19 → 43 listeners), a caveat the comparison panel is there to expose. Each seeded breakout leads its genre community's trending list. Small Hours (8 members) stays suppressed.

**Evaluated churn and suppression (step 6b.4).**
- **Churn:** genre communities lose 1.6–4.5 % of their members a week. Because a few people join or leave every week, the rest of the community is often 1–9 people. So the complement rule hides at least one week of the stayed cohort's figures in 26 of 36 community-weeks. Its single genre shift is still shown in all 36.
- **Newcomer wave:** it ranks first of 36 by membership growth. The newcomer share alone ranks it third, because it stays high in the week after the founding period. The wave is the only community-week where both are at least 50 %.
- **Community × country:** a view with the same rules would show only 45 of 649 cells (6.9 %), covering on average 16 % of a community's listeners. So **no community-by-region view is built**. A coarser grouping, such as continents, would be needed first.

The seeded generator includes membership periods, follow graphs, community preferences, newcomers, withdrawals and overlapping memberships (`synthetic-v3`, step 4.4; see PROGRESS.md 2026-12-18). Test centroid weighting, leave-one-out exclusion, empty vectors, hidden membership, temporal leakage, cohort churn, overlapping groups, suppression boundaries and recovery of seeded breakouts.
