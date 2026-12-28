# Distributed Print Job System (RabbitMQ)

Day 10 of "21 Days of Advanced Backend & System Design".

Print jobs wait in a RabbitMQ queue. Free printers pick them up. If a printer dies in the middle of a job, RabbitMQ gives the job to another printer.

**What is real:** RabbitMQ, the queues, the acknowledgements, and the printers (each one is its own operating system process, and "Kill" sends it `SIGKILL`).
**What is simulated:** the paper, the print jobs, the printing time and the paper jams.

<!-- ============ MY MEDIA: replace this block ============ -->
> **Video:** _add the LinkedIn video link here_
>
> **Screenshots:** _add images here, for example `![Dashboard](docs/images/dashboard.png)`_
<!-- ============ END OF MY MEDIA ============ -->

## Architecture

```mermaid
flowchart LR
  UI["Dashboard<br/>(React)"] -->|"HTTP: send job, kill, requeue"| API["API<br/>(Node.js)"]
  API -->|"live state"| UI
  API -->|"publish + confirm"| JX{{"print.jobs<br/>direct exchange"}}

  subgraph RabbitMQ
    JX -->|colour| QC[["print.colour"]]
    JX -->|bw| QB[["print.bw"]]
    JX -->|large| QL[["print.large"]]
    RX{{"print.retry<br/>fanout exchange"}} --> RQ[["print.retry-wait"]]
    RQ -->|"after 5 s"| JX
    DX{{"print.dead<br/>fanout exchange"}} --> DQ[["print.dead-letters"]]
  end

  QC --> PC["colour printers"]
  QB --> PB["black & white printers"]
  QL --> PL["large format printers"]
  PC & PB & PL -.->|"failed, try again"| RX
  QC & QB & QL -.->|"failed 3 times"| DX
  DQ -.->|"requeue button"| API
  PC & PB & PL --> R[("receipts<br/>jobs already printed")]
```

The API process starts the printers as child processes and gets their progress from them directly. That progress is only for the screen. The jobs travel only through RabbitMQ.

## Run it

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows, macOS) or Docker Engine with the Compose plugin (Linux). The commands are the same in PowerShell, Terminal and Bash.

```bash
git clone https://github.com/Tejas-lab-source/day10-advancedbackend-systemdesign.git
```

```bash
cd day10-advancedbackend-systemdesign
```

```bash
docker compose up --build
```

- Dashboard: http://localhost:3000
- RabbitMQ management page: http://localhost:15672 (user `demo`, password `demo`)
- Health check: http://localhost:3000/health

Stop with `Ctrl+C`. To delete all queues and history, so the next start is clean:

```bash
docker compose down -v
```

No `.env` file is needed. To change ports, speed or passwords, copy `.env.example` to `.env`. If you change the password later, run `docker compose down -v` first, because RabbitMQ creates its user only on the first start.

## Try the failure demo

### 1. Kill a printer in the middle of a job

In the dashboard: press **Send 10 mixed jobs**, then press **Kill** on a printer that is printing. Its job goes back to the queue, and the next free printer of that type prints it with the label "Redelivered".

Or with one command, in a second terminal:

```bash
docker compose exec app node src/demo.ts
```

Output of a real run:

```text
20:45:12 [DEMO] 1. Sent job 14813132 with 8 pages
20:45:12 [DEMO] 2. colour-1 is printing it
20:45:15 [DEMO] 3. Killed the process of colour-1 in the middle of the job
20:45:15 [DEMO] 4. RabbitMQ gave the job to colour-2
20:45:23 [DEMO] 5. colour-2 finished it. The job was not lost
```

### 2. Restart the broker

Send 20 jobs, then run:

```bash
docker compose restart rabbitmq
```

The dashboard shows "RabbitMQ offline", then "RabbitMQ online" with the waiting jobs still there. Printers reconnect by themselves and start their interrupted jobs again from page 1.

### 3. A job that always fails

Press **Send a job that always jams**. It fails 3 times, with 5 seconds between tries, and moves to the dead letter queue. Press **Fix & requeue** to print it.

## Tests

You need Node.js 26 and Docker (the integration tests start real RabbitMQ containers and remove them again).

```bash
cd backend
```

```bash
npm ci
```

```bash
npm test
```

| Tests | What they prove |
| --- | --- |
| `test/unit` | Input checks, the retry rule, and the dashboard state |
| `test/integration/printers.test.ts` | Routing, **killed printer**, retry, dead letter, requeue, duplicates, unreadable message |
| `test/integration/brokerRestart.test.ts` | Waiting jobs survive a hard kill of RabbitMQ, and everyone reconnects |
| `test/integration/backpressure.test.ts` | A full queue refuses new jobs. History survives an API restart |

## Develop without rebuilding the image

Start only RabbitMQ with its port open, then the API, then the dashboard on http://localhost:5173. Use one terminal for each.

```bash
docker run --rm --hostname rabbitmq -p 5672:5672 -e RABBITMQ_DEFAULT_USER=demo -e RABBITMQ_DEFAULT_PASS=demo rabbitmq:4.4.2-management-alpine
```

```bash
cd backend && npm ci && npm run dev
```

```bash
cd frontend && npm ci && npm run dev
```

(In old Windows PowerShell 5, `&&` does not work. Run the three parts one by one.)

## Folder structure

```text
backend/src/
  config.ts         all settings
  job.ts            what a job is, input checks, the retry rule
  topology.ts       exchanges, queues and bindings
  broker.ts         connection that reconnects by itself
  publisher.ts      publish and wait for the confirm
  printer.ts        ONE PRINTER: consume, print, ack
  printerEvents.ts  messages from a printer to the dashboard
  printerFleet.ts   starts and kills printer processes
  receipts.ts       remembers printed jobs, so a duplicate is skipped
  deadLetters.ts    looks at and requeues dead jobs
  printService.ts   the API's side of RabbitMQ
  jobBoard.ts       the state shown on the dashboard
  server.ts         HTTP API
  demo.ts           the failure demo as one command
  logger.ts         log lines with a [TAG]
backend/test/       unit and integration tests
frontend/src/       React dashboard
docs/               concept, speech, demo plan, LinkedIn post
```

Read `topology.ts` and `printer.ts` first. They hold the main idea.

## Technology choices

- **Quorum queues**, not classic queues. They are the replicated, crash-safe queue type for important data in RabbitMQ 4. See [docs/CONCEPT.md](docs/CONCEPT.md).
- **amqplib** is the well-known Node.js client. It is maintained, and it can reconnect by itself.
- **Node.js 26 (LTS)** runs TypeScript files directly, so the backend needs no build step.
- **Server-Sent Events** push the state to the browser. We only need one direction, so WebSockets are not needed.

## Known limits

- **One RabbitMQ node.** Jobs survive a process kill or a restart because they are on disk. They do not survive a broken disk. For that you need a cluster of 3 nodes.
- **Very new queues.** On a single node, a queue created less than about 2 seconds before a *hard kill* of RabbitMQ can disappear. I saw this with 4.4.2 while testing. A normal restart was safe. So wait a few seconds after the very first start.
- **A job can print twice.** If a printer dies after the last page but before it saves the receipt, the next printer prints the job again. This is at-least-once delivery. Software cannot un-print paper.
- **A killed job starts again from page 1.** Progress is not saved.
- **All printers run on one machine** and share a folder for receipts. With many machines, use a database with a unique job id.
- **Queue limit is not exact.** A few extra jobs can get in before RabbitMQ starts to refuse.
- **The dashboard shows the first 100 dead jobs**, and the API keeps the ids of finished jobs in memory. Fine for a demo, not for years of data.
- **No login.** The ports are open only on `127.0.0.1`. Do not put this on the internet.
- **At most 12 printers**, to protect your laptop.
