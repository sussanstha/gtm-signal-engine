# Hiring-Signal Engine (Clay → n8n → HubSpot)

Turns raw job posts into scored accounts in HubSpot, and spends enrichment credits only on accounts worth contacting.

- **Clay** reads each job post with an AI column, extracts structured fields, and scores and grades the company A, B or C.
- Only **A/B** companies get the paid steps: decision-maker search, a 3-provider email waterfall and a QC-checked opening line.
- **n8n** receives A/B rows by webhook and writes them into **HubSpot** with no duplicates, creates an *Apply* task and logs every row and every failure.

**Tested on 5 real job posts:** 1 graded B, 4 graded C (location rules or posts older than 45 days), so 4 of 5 rows never spent enrichment credits. Sending the same row again changed nothing in HubSpot.

```mermaid
flowchart LR
  A[Job post] --> B[Clay: AI extraction<br/>location, tools, pay, date, how to apply]
  B --> C[Clay: score + A/B/C grade]
  C -->|C| X[Stop: no credits spent]
  C -->|A/B| D[Decision maker +<br/>3-provider email waterfall]
  D --> E[AI opening line + QC formula]
  E -->|QC ok| F[n8n webhook<br/>secret header]
  E -->|QC fail| Y[Stays in Clay]
  F --> G[Find company by domain]
  G -->|new| H[Create company]
  G -->|exists| I[Write only empty or changed fields]
  H --> J[Upsert contact by email + link]
  I --> J
  J -->|new A/B company| K[Apply task, due next day,<br/>linked to company + contact]
  J --> L[(Run log)]
  K --> L
  G -.->|any HubSpot error| M[Error branch] -.-> L
```

## 1. Clay: read the post and score it

An AI column returns structured fields from the pasted job post: location policy, regions, tools named, pay as written, required hours, the main problem the hire must fix, the post date and how to apply. Formula columns turn them into a fit score and grade:

- worldwide or Asia-eligible roles score up; US-only, EU-only and single-country roles score down;
- Clay and n8n mentions add points;
- pay is normalised to a monthly figure;
- any post older than 45 days is graded C automatically.

![Clay extraction](docs/screenshots/01-clay-extract.jpg)

## 2. Grade first, spend credits only on A/B

Decision-maker search and the email waterfall have a run condition on the grade, so C rows show *Click to run* and cost nothing. The second row was graded B on its first run, before the post-age rule existed; with the rule it drops to C (the post was 178 days old).

![Clay grading](docs/screenshots/02-clay-grade.jpg)

## 3. Quality gate and push

The opening line only passes if a QC formula marks it `ok` (length, no template leftovers, no stock phrases, uses the contact's first name). Only `ok` rows are pushed to n8n; everything else stays in Clay. The row also carries how the post says to apply (link, email or form) and the post's age in days, which feed the HubSpot task.

![Clay QC and push](docs/screenshots/03-clay-qc-push.jpg)

## 4. n8n: the sync workflow

[`workflows/clay-hubspot-sync.json`](workflows/clay-hubspot-sync.json), 20 nodes:

| Step | What it does |
|---|---|
| Webhook | Accepts POSTs only with the secret header (n8n Header Auth credential). |
| Normalize Clay Row | Unwraps the body (`body`, `payload` or Clay's `JSON Output` column), reduces the domain to the bare host, lower-cases email and apply method, rounds the post age, and keeps the opening line only if `line_qa` is `ok`. Rejects rows without a domain. |
| Search Company By Domain | HubSpot CRM search on `domain`. |
| Plan Company Write | New domain: create with every non-empty field. Existing: write only fields that are empty in HubSpot, or signal fields that changed. Hand edits to other fields survive, and an identical re-send is `unchanged`. |
| Upsert Contact By Email | Batch upsert keyed on email, then associate the contact with the company. |
| New A/B Account? | Only a newly created A or B company gets an *Apply* task (due next day, priority HIGH for A, MEDIUM for B), linked to both company and contact. The task body holds the apply method and target, the post date and age, the decision maker and the opening line. |
| Build Log Row / Write Run Log | One row per processed record in an n8n data table: company, grade, company and contact action, whether a task was created, HubSpot id, run time and execution id. |
| Error branch | Every HubSpot call has an error output. Failures are logged with `company_action = error` and the failing step. |

[`workflows/sync-error-logger.json`](workflows/sync-error-logger.json) is set as the workflow's error workflow and logs anything that fails outside those branches. [`workflows/hubspot-property-setup.json`](workflows/hubspot-property-setup.json) creates the custom HubSpot properties once (safe to re-run).

![n8n workflow](docs/screenshots/04-n8n-workflow.jpg)

## 5. What lands in HubSpot

Each A/B company arrives with its grade and score, the problem the hire must fix, and where and how to apply. New A/B companies also get an *Apply* task assigned to the owner.

![HubSpot company](docs/screenshots/05-hubspot-company.jpg)
![HubSpot task](docs/screenshots/06-hubspot-task.jpg)

## 6. Run log

Rows 1 and 2 created two companies and their tasks. Row 3 re-sent the same company and nothing changed. Row 4 added the new apply-method and post-age fields, and row 5 re-sent it again with no change. Rows 4 and 5 carry the run time and execution id; rows 1 to 3 ran before those columns existed.

![Run log](docs/screenshots/07-run-log.jpg)

## Set it up

1. In n8n, create a HubSpot private-app credential (scopes: companies, contacts, tasks, properties) and a Header Auth credential for the webhook.
2. Import the three files in `workflows/`, attach the credentials, and run **HubSpot property setup** once.
3. Create an n8n data table for the run log and replace `YOUR_DATA_TABLE_ID` in the sync and error workflows. Replace `YOUR_HUBSPOT_OWNER_ID` in *Build Reach-Out Task*.
4. Set **Sync error logger** as the error workflow of **Clay → HubSpot sync**, then activate the sync.
5. In Clay, add an HTTP API column that POSTs each A/B row (QC `ok` only) to the webhook URL with the secret header. The row shape is in [`schema/clay-row.schema.json`](schema/clay-row.schema.json); [`examples/clay-row.example.json`](examples/clay-row.example.json) is a filled-in example.

## Tests

The two decision steps (row normalisation and the write plan) are mirrored as plain functions in [`src/sync-logic.js`](src/sync-logic.js) and tested without n8n or HubSpot:

```bash
npm test   # or: node --test
```

The tests cover domain cleaning, the three body wrappers, the QC gate on the opening line, rows without an email, re-sending an identical row (no change), keeping hand-edited fields, and when a task is created.

## Repository layout

```
workflows/   n8n exports (credentials and IDs removed)
schema/      JSON Schema of the row Clay sends
examples/    example row (fictional data)
src/         decision logic mirrored from the Code nodes
test/        node:test unit tests
docs/        screenshots (people's names and emails blurred)
```

Names, emails and account identifiers of real people are blurred in the screenshots.

## License

MIT
