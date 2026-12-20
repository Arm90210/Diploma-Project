# Հարցումների արագագործություն (քայլ 7.1)

Ստեղծված է `npm run perf:check -w apps/api` հրամանով 2026-12-19-ին, PostgreSQL 17 (`postgres:17-alpine`), տեղական տվյալների բազայում՝ բեռնված սինթետիկ տվյալներով։ Ժամանակները չափված են նույն պրոցեսում (առանց ցանցի), 5 կատարում մեկ տաքացումից հետո. մուտք պահանջող հարցումները կատարվում են ամենաշատ լսումներ ունեցող սինթետիկ լսողի անունից (140)։

## Տվյալների ծավալը

| Աղյուսակ | Տողեր |
| --- | ---: |
| ListeningEvent | 52131 |
| UserFollow | 4778 |
| Like | 3298 |
| User | 910 |
| MembershipPeriod | 625 |
| CommunityMember | 543 |
| Region | 236 |
| Track | 44 |

## Հարցումներ

| Հարցում | Կարգավիճակ | Միջնարժեք, մվ | Առավելագույն, մվ | SQL հրահանգներ | Տվյալների բազա, մվ (վերջին կատարում) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Կատալոգի որոնում — `/api/catalog/tracks?q=night&limit=50` | 200 | 4.5 | 6.8 | 6 | 4.7 |
| Կատալոգի ժանրեր — `/api/catalog/genres` | 200 | 2.1 | 2.5 | 1 | 0.6 |
| Music Pulse, սինթետիկ, բոլոր երկրները — `/api/pulse?origin=SYNTHETIC` | 200 | 90.1 | 100.5 | 8 | 35.5 |
| Music Pulse, սինթետիկ, US — `/api/pulse?origin=SYNTHETIC&region=US` | 200 | 71.4 | 76.7 | 8 | 31.6 |
| Music Pulse, մեր հարթակը — `/api/pulse?origin=REAL` | 200 | 4.2 | 5.7 | 7 | 3.0 |
| Community Pulse-ի ցուցակ — `/api/pulse/communities?origin=SYNTHETIC` | 200 | 1.5 | 1.7 | 1 | 0.9 |
| Community Pulse, մեկ համայնք — `/api/pulse/communities/syn-ambient-circle?origin=SYNTHETIC` | 200 | 6.8 | 9.4 | 9 | 3.8 |
| Երգի լսումների վիճակագրություն — `/api/listening/tracks/:id/stats` | 200 | 1.3 | 1.5 | 2 | 0.6 |
| Անձնական վիճակագրություն — `/api/listening/stats` | 200 | 2.9 | 4.1 | 8 | 2.7 |
| Լսումների պատմություն — `/api/listening/history?limit=50` | 200 | 2.9 | 5.9 | 9 | 2.4 |
| Առաջարկություններ — `/api/recommendations?limit=10` | 200 | 4.3 | 8.0 | 8 | 3.8 |
| Համայնքների առաջարկներ — `/api/discovery/communities` | 200 | 5.9 | 7.3 | 17 | 18.5 |
| Գործունեության հոսք — `/api/feed` | 200 | 10.5 | 13.8 | 21 | 11.8 |
| Համայնքների ցուցակ — `/api/communities` | 200 | 6.6 | 8.9 | 7 | 5.4 |

## Ամենադանդաղ հրահանգները՝ բացատրված

Բոլոր 70 տարբեր հրահանգները կրկին կատարվել են `EXPLAIN (ANALYZE, BUFFERS)`-ով՝ գրանցված պարամետրերով. բացատրվել է 69 SELECT հրահանգ։ 1000 և ավելի տող կարդացող հաջորդական սկանավորումներ՝ Music Pulse, սինթետիկ, բոլոր երկրները (ListeningEvent)։ Ստորև ներկայացված են կատարման ժամանակով ամենադանդաղ ութը. յուրաքանչյուրի տակ նշված են կարդացված բոլոր աղյուսակները և կարդալու եղանակը։

### 1. Music Pulse, սինթետիկ, բոլոր երկրները — կատարում 8.0 մվ, պլանավորում 0.1 մվ

- Seq Scan, ListeningEvent՝ 31917 տող

<details><summary>SQL</summary>

```sql
SELECT "public"."ListeningEvent"."id", "public"."ListeningEvent"."userId", "public"."ListeningEvent"."trackId", "public"."ListeningEvent"."occurredAt", "public"."ListeningEvent"."regionId" FROM "public"."ListeningEvent" WHERE ("public"."ListeningEvent"."dataOrigin" = CAST($1::text AS "public"."DataOrigin") AND "public"."ListeningEvent"."occurredAt" >= $2 AND "public"."ListeningEvent"."occurredAt" < $3) OFFSET $4
```

</details>

### 2. Community Pulse, մեկ համայնք — կատարում 0.6 մվ, պլանավորում 0.2 մվ

- Bitmap Heap Scan, ListeningEvent՝ 890 տող

<details><summary>SQL</summary>

```sql
SELECT "public"."ListeningEvent"."id", "public"."ListeningEvent"."userId", "public"."ListeningEvent"."trackId", "public"."ListeningEvent"."occurredAt" FROM "public"."ListeningEvent" WHERE ("public"."ListeningEvent"."dataOrigin" = CAST($1::text AS "public"."DataOrigin") AND "public"."ListeningEvent"."userId" IN ($2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40,$41,$42,$43,$44,$45,$46,$47,$48,$49,$50,$51,$52,$53,$54,$55,$56,$57,$58,$59,$60,$61,$62) AND "public"."ListeningEvent"."occurredAt" >= $63 AND "public"."ListeningEvent"."occurredAt" < $64) OFFSET $65
```

</details>

### 3. Music Pulse, սինթետիկ, բոլոր երկրները — կատարում 0.5 մվ, պլանավորում 0.3 մվ

- Seq Scan, Like՝ 317 տող
- Seq Scan, Track՝ 36 տող
- Seq Scan, User՝ 908 տող

<details><summary>SQL</summary>

```sql
SELECT "public"."Like"."userId", "public"."Like"."trackId", "public"."Like"."createdAt" FROM "public"."Like" LEFT JOIN "public"."User" AS "j0" ON ("j0"."id") = ("public"."Like"."userId") LEFT JOIN "public"."Track" AS "j1" ON ("j1"."id") = ("public"."Like"."trackId") WHERE ("public"."Like"."createdAt" >= $1 AND "public"."Like"."createdAt" < $2 AND ("j0"."dataOrigin" = CAST($3::text AS "public"."DataOrigin") AND ("j0"."id" IS NOT NULL)) AND ("j1"."dataOrigin" = CAST($4::text AS "public"."DataOrigin") AND ("j1"."id" IS NOT NULL))) OFFSET $5
```

</details>

### 4. Community Pulse-ի ցուցակ — կատարում 0.3 մվ, պլանավորում 0.1 մվ

- Seq Scan, Community՝ 8 տող
- Seq Scan, CommunityMember՝ 543 տող

<details><summary>SQL</summary>

```sql
SELECT "public"."Community"."id", "public"."Community"."slug", "public"."Community"."name", COALESCE("aggr_selection_0_CommunityMember"."_aggr_count_members", 0) AS "_aggr_count_members" FROM "public"."Community" LEFT JOIN (SELECT "public"."CommunityMember"."communityId", COUNT(*) AS "orderby_aggregator" FROM "public"."CommunityMember" WHERE 1=1 GROUP BY "public"."CommunityMember"."communityId") AS "orderby_1_CommunityMember" ON ("public"."Community"."id" = "orderby_1_CommunityMember"."communityId") LEFT JOIN (SELECT "public"."CommunityMember"."communityId", COUNT(*) AS "_aggr_count_members" FROM "public"."CommunityMember" WHERE 1=1 GROUP BY "public"."CommunityMember"."communityId") AS "aggr_selection_0_CommunityMember" ON ("public"."Community"."id" = "aggr_selection_0_CommunityMember"."communityId") WHERE "public"."Community"."dataOrigin" = CAST($1::text AS "public"."DataOrigin") ORDER BY COALESCE("orderby_1_CommunityMember"."orderby_aggregator", $2) DESC, "public"."Community"."slug" ASC OFFSET $3
```

</details>

### 5. Music Pulse, սինթետիկ, բոլոր երկրները — կատարում 0.2 մվ, պլանավորում 0.2 մվ

- Seq Scan, Region՝ 236 տող

<details><summary>SQL</summary>

```sql
SELECT "public"."Region"."id", "public"."Region"."code", "public"."Region"."name" FROM "public"."Region" WHERE 1=1 ORDER BY "public"."Region"."name" ASC OFFSET $1
```

</details>

### 6. Կատալոգի որոնում — կատարում 0.2 մվ, պլանավորում 1.0 մվ

- Seq Scan, Track՝ 8 տող
- Seq Scan, Artist՝ 2 տող
- Seq Scan, TrackGenre՝ 44 տող
- Index Scan, Genre (Genre_pkey)՝ 0 տող

<details><summary>SQL</summary>

```sql
SELECT "public"."Track"."id", "public"."Track"."slug", "public"."Track"."title", "public"."Track"."durationMs", "public"."Track"."audioKey", "public"."Track"."coverKey", "public"."Track"."artistId" FROM "public"."Track" LEFT JOIN "public"."Artist" AS "j0" ON ("j0"."id") = ("public"."Track"."artistId") WHERE ("public"."Track"."dataOrigin" = CAST($1::text AS "public"."DataOrigin") AND ("public"."Track"."title" ILIKE ('%' || $2 || '%') OR ("j0"."name" ILIKE ('%' || $3 || '%') AND ("j0"."id" IS NOT NULL)) OR EXISTS(SELECT "t1"."trackId" FROM "public"."TrackGenre" AS "t1" LEFT JOIN "public"."Genre" AS "j2" ON ("j2"."id") = ("t1"."genreId") WHERE ("j2"."name" ILIKE ('%' || $4 || '%') AND ("j2"."id" IS NOT NULL) AND ("public"."Track"."id") = ("t1"."trackId") AND "t1"."trackId" IS NOT NULL)))) ORDER BY "public"."Track"."createdAt" ASC, "public"."Track"."slug" ASC LIMIT $5 OFFSET $6
```

</details>

### 7. Community Pulse, մեկ համայնք — կատարում 0.1 մվ, պլանավորում 0.2 մվ

- Bitmap Heap Scan, Like՝ 23 տող
- Seq Scan, Track՝ 36 տող

<details><summary>SQL</summary>

```sql
SELECT "public"."Like"."userId", "public"."Like"."trackId", "public"."Like"."createdAt" FROM "public"."Like" LEFT JOIN "public"."Track" AS "j0" ON ("j0"."id") = ("public"."Like"."trackId") WHERE ("public"."Like"."userId" IN ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40,$41,$42,$43,$44,$45,$46,$47,$48,$49,$50,$51,$52,$53,$54,$55,$56,$57,$58,$59,$60,$61) AND "public"."Like"."createdAt" >= $62 AND "public"."Like"."createdAt" < $63 AND ("j0"."dataOrigin" = CAST($64::text AS "public"."DataOrigin") AND ("j0"."id" IS NOT NULL))) OFFSET $65
```

</details>

### 8. Համայնքների առաջարկներ — կատարում 0.1 մվ, պլանավորում 0.2 մվ

- Seq Scan, User՝ 2 տող
- Bitmap Heap Scan, UserFollow՝ 0 տող
- Index Scan, User (User_pkey)՝ 0 տող

<details><summary>SQL</summary>

```sql
SELECT "public"."UserFollow"."followerId", "public"."UserFollow"."followedId", "public"."UserFollow"."createdAt" FROM "public"."UserFollow" LEFT JOIN "public"."User" AS "j0" ON ("j0"."id") = ("public"."UserFollow"."followerId") LEFT JOIN "public"."User" AS "j1" ON ("j1"."id") = ("public"."UserFollow"."followedId") WHERE (("j0"."dataOrigin" = CAST($1::text AS "public"."DataOrigin") AND ("j0"."id" IS NOT NULL)) AND ("j1"."dataOrigin" = CAST($2::text AS "public"."DataOrigin") AND ("j1"."id" IS NOT NULL))) OFFSET $3
```

</details>

