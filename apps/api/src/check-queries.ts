// Query-performance check (step 7.1): `npm run perf:check -w apps/api`.
//
// Builds the real services on their own PrismaClient with query logging, times every read
// endpoint that touches the large tables (5 timed runs after one warm-up), records the SQL each
// one runs, then asks PostgreSQL for EXPLAIN (ANALYZE, BUFFERS) of the slowest distinct
// statements. Writes docs/PERFORMANCE.md. It needs the synthetic dataset (npm run db:synthetic);
// it creates one temporary session for the busiest synthetic listener and removes it at the end.
// Nothing else is written.
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp } from './app.js';
import { communityPulseService } from './modules/analytics/community-service.js';
import { pulseService } from './modules/analytics/service.js';
import { sessionService, tokenDigest } from './modules/auth/sessions.js';
import { catalogService } from './modules/catalog/service.js';
import { communityService } from './modules/communities/service.js';
import { discoveryService } from './modules/discovery/service.js';
import { feedService } from './modules/feed/service.js';
import { libraryService } from './modules/library/service.js';
import { listeningService } from './modules/listening/service.js';
import { postService } from './modules/posts/service.js';
import { recommendationService } from './modules/recommend/service.js';
import { reviewService } from './modules/reviews/service.js';
import { socialService } from './modules/social/service.js';

type Logged = { sql: string; params: string; ms: number };
const RUNS = 5;

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required; configure apps/api/.env');
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 10 /* the API's own pool size */ }), log: [{ level: 'query', emit: 'event' }] });
let capture: Logged[] | null = null;
db.$on('query', event => { capture?.push({ sql: event.query, params: event.params, ms: Number(event.duration) }); });

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]!; };
const shape = (sql: string) => sql.replace(/\s+/g, ' ').trim();

type PlanNode = { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number; Plans?: PlanNode[] };
function nodes(plan: PlanNode, out: PlanNode[] = []) { out.push(plan); for (const child of plan.Plans ?? []) nodes(child, out); return out; }

async function main() {
  const counts = await db.$queryRaw<{ origin: string; n: number }[]>`SELECT "dataOrigin"::text AS origin, count(*)::int AS n FROM "ListeningEvent" GROUP BY 1`;
  const synthetic = counts.find(row => row.origin === 'SYNTHETIC')?.n ?? 0;
  if (!synthetic) throw new Error('No synthetic listens: run npm run db:synthetic first.');
  const [busiest] = await db.$queryRaw<{ id: string; n: number }[]>`SELECT "userId" AS id, count(*)::int AS n FROM "ListeningEvent" WHERE "dataOrigin" = 'SYNTHETIC' GROUP BY 1 ORDER BY 2 DESC LIMIT 1`;
  const [region] = await db.$queryRaw<{ code: string }[]>`SELECT r."countryCode" AS code FROM "ListeningEvent" e JOIN "Region" r ON r.id = e."regionId" WHERE e."dataOrigin" = 'SYNTHETIC' GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`;
  const [community] = await db.$queryRaw<{ slug: string }[]>`SELECT c.slug FROM "Community" c JOIN "User" u ON u.id = c."ownerId" WHERE u."dataOrigin" = 'SYNTHETIC' ORDER BY c.slug LIMIT 1`;
  const [track] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM "Track" WHERE "dataOrigin" = 'REAL' ORDER BY slug LIMIT 1`;
  const sizes = await db.$queryRaw<{ name: string; rows: number }[]>`SELECT relname AS name, n_live_tup::int AS rows FROM pg_stat_user_tables WHERE n_live_tup > 0 ORDER BY n_live_tup DESC LIMIT 8`;
  if (!busiest || !region || !community || !track) throw new Error('The synthetic dataset or demo catalog is incomplete.');

  const token = randomBytes(32).toString('hex');
  const session = await db.session.create({ data: { userId: busiest.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 15 * 60_000) }, select: { id: true } });
  try {
    const posts = postService(db);
    const app = createApp({
      checkDatabase: async () => {}, sessions: sessionService(db), catalog: catalogService(db), library: libraryService(db), listening: listeningService(db),
      pulse: pulseService(db), recommendations: recommendationService(db), social: socialService(db), communities: communityService(db), posts,
      feed: feedService(db, posts), discovery: discoveryService(db), communityPulse: communityPulseService(db), reviews: reviewService(db),
    });
    const cookie = `musicsphere_session=${token}`;
    const endpoints: { label: string; path: string; signedIn?: boolean }[] = [
      { label: 'Կատալոգի որոնում', path: '/api/catalog/tracks?q=night&limit=50' },
      { label: 'Կատալոգի ժանրեր', path: '/api/catalog/genres' },
      { label: 'Music Pulse, սինթետիկ, բոլոր երկրները', path: '/api/pulse?origin=SYNTHETIC' },
      { label: `Music Pulse, սինթետիկ, ${region.code}`, path: `/api/pulse?origin=SYNTHETIC&region=${region.code}` },
      { label: 'Music Pulse, մեր հարթակը', path: '/api/pulse?origin=REAL' },
      { label: 'Community Pulse-ի ցուցակ', path: '/api/pulse/communities?origin=SYNTHETIC' },
      { label: 'Community Pulse, մեկ համայնք', path: `/api/pulse/communities/${community.slug}?origin=SYNTHETIC` },
      { label: 'Երգի լսումների վիճակագրություն', path: `/api/listening/tracks/${track.id}/stats` },
      { label: 'Անձնական վիճակագրություն', path: '/api/listening/stats', signedIn: true },
      { label: 'Լսումների պատմություն', path: '/api/listening/history?limit=50', signedIn: true },
      { label: 'Առաջարկություններ', path: '/api/recommendations?limit=10', signedIn: true },
      { label: 'Համայնքների առաջարկներ', path: '/api/discovery/communities', signedIn: true },
      { label: 'Գործունեության հոսք', path: '/api/feed', signedIn: true },
      { label: 'Համայնքների ցուցակ', path: '/api/communities', signedIn: true },
    ];

    const results: { label: string; path: string; status: number; median: number; max: number; queries: number; dbMs: number }[] = [];
    const statements = new Map<string, Logged & { label: string; worst: number }>();
    for (const endpoint of endpoints) {
      const call = () => { const req = request(app).get(endpoint.path); return endpoint.signedIn ? req.set('Cookie', cookie) : req; };
      await call(); // warm-up: connection, plan cache, first-load work
      const times: number[] = [];
      let status = 0, logged: Logged[] = [];
      for (let run = 0; run < RUNS; run++) {
        capture = [];
        const started = performance.now();
        status = (await call()).status;
        times.push(performance.now() - started);
        logged = capture;
        capture = null;
      }
      results.push({ label: endpoint.label, path: endpoint.path, status, median: median(times), max: Math.max(...times), queries: logged.length, dbMs: logged.reduce((sum, item) => sum + item.ms, 0) });
      for (const item of logged) {
        const key = shape(item.sql);
        const known = statements.get(key);
        if (!known || item.ms > known.worst) statements.set(key, { ...item, label: endpoint.label, worst: item.ms });
      }
    }

    // Every distinct statement, explained with its real parameters and ranked by PostgreSQL's own
    // execution time. (The logged durations include waiting for a pooled connection when an
    // endpoint runs queries in parallel, so they are not a fair ranking.)
    const reads = [...statements.values()].filter(item => /^\s*(SELECT|WITH)/i.test(item.sql));
    let plans: { label: string; worst: number; execution: number; planning: number; scans: string[]; largeSeqScans: string[]; sql: string; error?: string }[] = [];
    for (const item of reads) {
      try {
        const params = JSON.parse(item.params) as unknown[];
        const [row] = await db.$queryRawUnsafe<{ 'QUERY PLAN': [{ Plan: PlanNode; 'Execution Time': number; 'Planning Time': number }] }[]>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${item.sql}`, ...params);
        const explained = row!['QUERY PLAN'][0];
        const all = nodes(explained.Plan);
        const scans = all.filter(node => /Scan/.test(node['Node Type']) && node['Relation Name']).map(node => `${node['Node Type']}, ${node['Relation Name']}${node['Index Name'] ? ` (${node['Index Name']})` : ''}՝ ${(node['Actual Rows'] ?? 0) * (node['Actual Loops'] ?? 1)} տող`);
        const largeSeqScans = all.filter(node => node['Node Type'] === 'Seq Scan' && (node['Actual Rows'] ?? 0) * (node['Actual Loops'] ?? 1) >= 1000).map(node => node['Relation Name']!);
        plans.push({ label: item.label, worst: item.worst, execution: explained['Execution Time'], planning: explained['Planning Time'], scans: [...new Set(scans)], largeSeqScans, sql: shape(item.sql) });
      } catch (error) {
        plans.push({ label: item.label, worst: item.worst, execution: NaN, planning: NaN, scans: [], largeSeqScans: [], sql: shape(item.sql), error: (error as Error).message.split('\n')[0] ?? 'unknown error' });
      }
    }

    const explainedCount = plans.filter(plan => !plan.error).length, failed = plans.filter(plan => plan.error);
    const wide = plans.filter(plan => plan.largeSeqScans.length);
    plans = plans.filter(plan => !plan.error).sort((a, b) => b.execution - a.execution).slice(0, 8);
    const ms = (value: number) => Number.isFinite(value) ? value.toFixed(1) : '—';
    const lines = [
      '# Հարցումների արագագործություն (քայլ 7.1)',
      '',
      `Ստեղծված է \`npm run perf:check -w apps/api\` հրամանով ${new Date().toISOString().slice(0, 10)}-ին, PostgreSQL ${(await db.$queryRaw<{ server_version: string }[]>`SHOW server_version`)[0]!.server_version}, տեղական տվյալների բազայում՝ բեռնված սինթետիկ տվյալներով։ Ժամանակները չափված են նույն պրոցեսում (առանց ցանցի), ${RUNS} կատարում մեկ տաքացումից հետո. մուտք պահանջող հարցումները կատարվում են ամենաշատ լսումներ ունեցող սինթետիկ լսողի անունից (${busiest.n})։`,
      '',
      '## Տվյալների ծավալը',
      '',
      '| Աղյուսակ | Տողեր |', '| --- | ---: |',
      ...sizes.map(row => `| ${row.name} | ${row.rows} |`),
      '',
      '## Հարցումներ',
      '',
      '| Հարցում | Կարգավիճակ | Միջնարժեք, մվ | Առավելագույն, մվ | SQL հրահանգներ | Տվյալների բազա, մվ (վերջին կատարում) |', '| --- | ---: | ---: | ---: | ---: | ---: |',
      ...results.map(row => `| ${row.label} — \`${row.path.replace(/[0-9a-f-]{36}/, ':id')}\` | ${row.status} | ${ms(row.median)} | ${ms(row.max)} | ${row.queries} | ${ms(row.dbMs)} |`),
      '',
      '## Ամենադանդաղ հրահանգները՝ բացատրված',
      '',
      `Բոլոր ${statements.size} տարբեր հրահանգները կրկին կատարվել են \`EXPLAIN (ANALYZE, BUFFERS)\`-ով՝ գրանցված պարամետրերով. բացատրվել է ${explainedCount} SELECT հրահանգ${failed.length ? `, իսկ ${failed.length}-ը հնարավոր չեղավ բացատրել (${[...new Set(failed.map(plan => plan.error))].join('; ')})` : ''}։ ${wide.length ? `1000 և ավելի տող կարդացող հաջորդական սկանավորումներ՝ ${wide.map(plan => `${plan.label} (${[...new Set(plan.largeSeqScans)].join(', ')})`).join('; ')}։` : 'Ոչ մի հրահանգ հաջորդական սկանավորումով 1000 և ավելի տող չի կարդում։'} Ստորև ներկայացված են կատարման ժամանակով ամենադանդաղ ութը. յուրաքանչյուրի տակ նշված են կարդացված բոլոր աղյուսակները և կարդալու եղանակը։`,
      '',
      ...plans.flatMap((plan, index) => [
        `### ${index + 1}. ${plan.label} — կատարում ${ms(plan.execution)} մվ, պլանավորում ${ms(plan.planning)} մվ`,
        '',
        plan.scans.map(scan => `- ${scan}`).join('\n') || '- (աղյուսակների սկանավորում չկա)',
        '',
        '<details><summary>SQL</summary>',
        '',
        '```sql',
        plan.sql.length > 1500 ? `${plan.sql.slice(0, 1500)} …` : plan.sql,
        '```',
        '',
        '</details>',
        '',
      ]),
    ];
    const out = fileURLToPath(new URL('../../../docs/PERFORMANCE.md', import.meta.url));
    writeFileSync(out, `${lines.join('\n')}\n`);
    console.table(results.map(row => ({ endpoint: row.label, status: row.status, medianMs: Number(row.median.toFixed(1)), maxMs: Number(row.max.toFixed(1)), queries: row.queries })));
    console.log(`Explained ${explainedCount} statements; ${failed.length} failed; large sequential scans in: ${wide.map(plan => plan.label).join(', ') || 'none'}`);
    for (const plan of plans) console.log(`${ms(plan.execution).padStart(7)} ms  ${plan.label}: ${plan.scans.join('; ')}`);
    console.log(`Wrote ${out}`);
  } finally {
    await db.session.delete({ where: { id: session.id } }).catch(() => {});
    await db.$disconnect();
  }
}

await main();
