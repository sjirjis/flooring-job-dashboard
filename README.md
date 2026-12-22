# Flooring job dashboard

A morning board for installers that pulls jobs overnight, flags missing material and prints pick tickets.

**[Try the live demo](https://larkfield-flooring-demo.steven-cc4.workers.dev)** (a two-minute narrated video is at the top of the page)

[![The demo's main screen](screenshots/desktop.png)](https://larkfield-flooring-demo.steven-cc4.workers.dev)

## The problem

The crew is at the house and the carpet is still at the supplier.

## What it does

- Pulls yesterday's, today's and tomorrow's jobs from the job software on a schedule
- Flags material that is short or late before the truck is loaded
- Builds tomorrow's pick tickets for every crew as one PDF
- Lets crews check in from the field, and keeps that when the next sync runs
- Keeps showing the last good data if the job software is down

## What is real and what is simulated

The business is made up. Each visitor gets a private copy of the data, erased after about a day.

| Part | State |
|---|---|
| Board, database, sync, field check-in, PDF | Real |
| Job software it reads from | Simulated, with made-up jobs |
| Recap email | Simulated: an on-screen inbox |

## How it is built

- `src/sync.js`: reads every page, then applies it in one transaction, so running it twice can't duplicate a job
- `src/jobsystem.js`: the stand-in job software
- `public/pickpdf.js`: builds the PDF in the browser
- `src/worker.js`: requests and the hourly schedule

## Run it

Needs [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm start
```

Then open http://localhost:4330.

## Test it

The browser tests use Microsoft Edge. Stop the running copy first.

```
npm test
```

## More

[See my other demos](https://stevenjirjisportfolio-d30rdy6d3p.live-website.com/) or [find me on Upwork](https://www.upwork.com/freelancers/~01fefd062f114e8558).
