# Demonstration script

A rehearsed walkthrough of MusicSphere for the defense, about 15 minutes. It shows each part of the system working, and links each screen to the mathematics behind it.

It was rehearsed end to end on 2026-12-20 on a clean installation. The code was a fresh clone from GitHub, installed with [SETUP.md](SETUP.md) into an empty database, with Node 24.22 and npm 11.19. Every step below was done in that installation, and every number quoted is what the screen showed.

## Before the defense

**The day before**
1. Install following [SETUP.md](SETUP.md), including `npm run db:seed` and `npm run db:synthetic`. On an existing installation, `git pull`, `npm ci`, `npm run db:generate` and `npm run db:migrate` bring it up to date.
2. Run `npm test` and `npm run test:db`. Both should pass.
3. Prepare a short audio file you made or may share: WAV, MP3 or FLAC, at least 5 seconds. Optionally add a cover of at least 200 × 200 px. If you have nothing else, the repository's own test files `apps/api/test/fixtures/media/tone.mp3` and `cover.jpg` work. They are a 6-second generated tone and a test pattern.
4. Decide whether to register live (recommended: it takes 30 seconds and shows the account rules) or to use an account made in advance.

**Ten minutes before**
1. Start the database (`docker compose up -d --wait db`), then `npm run dev`. Wait until the terminal shows `API: http://localhost:3001` before opening the browser. A page opened earlier says "Account server unavailable"; press **Reconnect**.
2. Open <http://127.0.0.1:5173> in a browser window at least 1280 px wide, at 100 % zoom.
3. Keep these open in other tabs: [MATHEMATICS.md](MATHEMATICS.md) §9 (results), [DIAGRAMS.md](DIAGRAMS.md) Figures 1, 5 and 6, and the three evaluation reports.
4. Turn the volume on: the demo tracks are short original audio studies, 24 seconds each.

**If something fails on the day,** the mathematics does not depend on the app. `npm run pulse:evaluate`, `recommend:evaluate` and `communities:evaluate` need no database and regenerate the reports in seconds, identically.

## The walkthrough

Times are targets. The **Say** lines are the point to make; the links name where the details are.

### 1. What MusicSphere is (1 min)

Show [DIAGRAMS.md](DIAGRAMS.md), Figure 1.

**Say:** a music platform that records only *qualified* listens and analyses them in three ways:
- how genre taste differs between countries;
- which tracks are genuinely trending;
- what each listener, and each community, might like next.

The formulas are ordinary tested TypeScript, and the evaluation uses the same code as the app.

### 2. Account and first look (1.5 min)

1. As a guest, press **Play the mix**. Show pause, seek, next, the queue (list button in the player) and shuffle.
2. Press **Sign in**, then **Create an account**. Give a display name, a username, an email and a password of at least 15 characters. Then sign in.
   - **Say:** passwords are hashed with scrypt; the session is an HttpOnly cookie; sign-in is rate limited.
3. Scroll to **For you**: "Not enough listening yet — here are tracks you haven't heard."
   - **Say:** personal recommendations need at least 5 listeners with similar taste, so one person's listening can't be read off the list (MATHEMATICS §2). On a new installation, that is the honest answer.

### 3. Upload a track (1.5 min)

1. Sidebar → **Share your music**.
2. Choose the audio file and the cover, give a title and one genre, and tick the rights declaration. Press **Upload to MusicSphere**.
3. It appears under **Your uploads**, with its format, size and declaration date.
4. Search for its title in the top bar: it is in the public catalog now.

**Say:** files are checked by their content, not their name, and stored under a generated name. Covers lose hidden data such as location. Streaming supports seeking (byte ranges).

### 4. A listen that counts (2 min)

1. Play **Blue Room** and let it run for at least 12 seconds without skipping.
   - **Say:** the threshold is `min(30 s, half the track)`, and these tracks are 24 s.
2. Watch it disappear from **For you**: that list holds only tracks you haven't heard.
   - Tip: like tracks from the track page, not from For you, because that list re-orders the moment a listen counts.
3. **Your library → Recently played** shows the counted listen.
4. Open the track page (the **•••** button on a row). It shows:
   - **Your counted listens: 1**;
   - **Listeners on MusicSphere: < 10**, "Shown from 10 listeners".

**Say:** the browser only reports where the media is and whether it plays. The server credits time and decides (MATHEMATICS §1; DIAGRAMS Figure 5). Pausing and skipping ahead earn nothing, and a replay counts again only after 30 minutes. Groups under 10 are never shown.

### 5. Library, playlist and review (1.5 min)

1. On the Blue Room page press **Like**.
2. On your uploaded track press **+** (Add to playlist), then **New playlist**. Type a name and press Enter. The new playlist already contains the track.
3. In the library, switch **Public playlist** on: "Anyone with the link can see it". **Open its page**.
4. On a track page, **Rate this track**: 4 stars, a sentence, and switch **Public review** on. The page shows "1 public rating".

**Say:** everything is private by default. Private reviews never count in the average.

### 6. Communities (1.5 min)

1. **Communities → Explore communities → New community**. Type a name and press Enter; the address is filled in automatically.
2. Write a post, link a track in the **No track** menu, and press **Post**. React with 🔥.
3. Open the **Trends** tab: "Not enough members listening yet."
   - **Say:** Community Pulse needs 10 members who opted in.
   - It shows **Members 0** although the header says 1 member. Trends counts complete UTC days only, so a community made today appears tomorrow.

### 7. Music Pulse: the mathematics (4 min)

Open **Music Pulse**; it starts on **Synthetic demonstration**.

**Say first:** this is a generated dataset with *planted* patterns, labelled as such everywhere, and never mixed with real data. It has 908 listeners in 17 countries and 52 126 counted listens, from seed 20261117 (DIAGRAMS Figure 7).

1. **The map** (Listeners): countries coloured by listeners this week. Iceland stays grey: it has only 8 listeners, under the threshold.
2. **Trending now:**
   - The three planted breakouts are on top: Electronic sample 2 (78.3), Hip-Hop sample 3 (76.5) and Indie sample 1 (71.4). Each row shows U₀ → U₁, the growth g, the like and repeat rates and the score.
   - The one-day spike, Ambient sample 1, has the largest raw growth (+330 %) yet ranks 7th.
   - **Say:** walk through the formula on the screen and the worked example in MATHEMATICS §5. Precision@3 is 1.00, against 0.33 for raw growth and for popularity.
3. **Countries:** choose **Armenia** in the region menu, then the map's **Similarity** view, then the **globe** button to see the whole world.
   - **Say:** similarity is 1 − total variation distance between genre mixes (MATHEMATICS §4). Estimated and planted distances correlate at 0.905.
4. **Community Pulse** (further down), **Jazz Circle**:
   - Members 112, +124 %, from a planted newcomer wave.
   - "New members or new taste?": Jazz is 28 % of everyone's listening but 33 % among those who stayed.
   - **Say:** so the change is new people, not changed taste (MATHEMATICS §7). Small Hours (8 members) stays hidden.
5. Switch to **Our platform**: "No country has 10 or more listeners this week yet, so the whole map stays grey."
   - **Say:** this is the privacy threshold working on real data, not an error.

### 8. Profile and consent (1 min)

1. **Profile → What you've been playing:** counted listens, listening time, genre mix.
   - "Compared with others" waits for 10 other listeners.
2. **Your country in Music Pulse:** choose Armenia (or click it on the map), tick the consent box, then **Share country**.
   - The page shows "Sharing: Armenia since …".
   - Then **Withdraw and remove from past listens**.
   - **Say:** a country is used only with explicit consent, and withdrawing also removes it from past listens. No GPS or IP address is used.
3. **Sharing:** "Take part in community suggestions and trends" is off by default.

### 9. Results and limits (2 min)

Show [MATHEMATICS.md](MATHEMATICS.md) §9.

| Question | Result | Baseline |
| --- | --- | --- |
| Trend score finds the planted breakouts | Precision@3 = 1.00 | 0.33 |
| Recommendations | NDCG@10 = 0.409 | 0.294 (popularity) |
| Community suggestions | NDCG@3 = 0.598 | 0.226 (member count) |

**Say the main limitation plainly:** the generator plants the very patterns the models look for. So the results show the implementation recovers known structure, not how real listeners behave; that needs real, consented data.

## Questions to expect

| Question | Short answer | Details |
| --- | --- | --- |
| Can someone fake listens? | A modified client can report plausible positions. The server bounds credit by real time and sequence numbers, and applies a 30-minute cooldown and a cap of 3 per day; it cannot prove audio played | MATHEMATICS §1 |
| Why cosine similarity? | It compares the proportions of taste, not how much someone listens | MATHEMATICS §2 |
| Why percentile ranks in the trend score? | They put growth and rates on one scale, and a single extreme value can't dominate | MATHEMATICS §5 |
| Why total variation? | A metric in [0, 1], readable as the largest share difference any set of genres can have | MATHEMATICS §4 |
| Are the weights learned? | No. They are declared and shown; the evaluation tests sensitivity, and only the neighbour count was tuned, on validation data | MATHEMATICS §5–6 |
| Is the privacy threshold anonymity? | No. It is a project safeguard, not differential privacy | MATHEMATICS §8 |
| Why no personal picks in the demo? | They need 5 similar real listeners; the evaluation shows the method on synthetic data | EVALUATION-RECOMMENDATIONS.md |

## Rehearsing again on a clean database

The rehearsal leaves an account, an upload, a playlist and a community behind. The app cannot delete accounts. To rehearse on a fresh database without touching your main one, use a second database in the same PostgreSQL:

```sh
docker compose exec db createdb -U music music_demo     # prefix with sudo if needed
```

Then edit `apps/api/.env`:
1. Change the database name at the end of `DATABASE_URL` from `music_diploma` to `music_demo`.
2. Give the demo **its own uploads folder**, for example `STORAGE_DIR="/tmp/musicsphere-demo-storage"`. This is not optional: when the API starts, and every hour, it deletes uploaded files that its current database does not refer to. Pointed at `music_demo` with the default folder, it would delete the uploads of `music_diploma`.

Run `npm run db:migrate`, `npm run db:seed` and `npm run db:synthetic`, then `npm run dev`. Afterwards, restore both lines in `.env`, delete the demo storage folder, and remove the database:

```sh
docker compose exec db dropdb -U music music_demo
```

The 2026-12-20 rehearsal used exactly this layout: a separate empty database on the same server, with a separate uploads folder (the clone's own `apps/api/storage`). The database was created with SQL (`CREATE DATABASE`), since Docker needed `sudo` on that machine.

## Notes

- The interface is responsive, with bottom navigation on phones. The walkthrough is designed for a desktop window.
- Audio, covers and map: the demo audio and covers are original, generated by `scripts/generate-demo-assets.py`. The map is Natural Earth (public domain), converted by `scripts/build-world-map.py`. No third-party recordings or album art are included.
