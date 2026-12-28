# Recording plan

## Before recording

1. Close other programs that use port 3000 or 15672.
2. Start clean, so the counters are at zero:

   ```bash
   docker compose down -v
   ```

   ```bash
   docker compose up --build -d
   ```

3. Open http://localhost:3000 in full screen (F11), at 1920 x 1080. Choose light or dark mode.
4. Wait until the top says "RabbitMQ online" and all printers say "Free".
5. Open a terminal with large text in the project folder. Type this command, but **do not press Enter yet**:

   ```bash
   docker compose restart rabbitmq
   ```

6. Optional: a second terminal with the live logs:

   ```bash
   docker compose logs -f --no-log-prefix app
   ```

7. Do one full practice run. Then do step 2 again, so you start with zeros.

## The plan

The times fit a calm speaking speed of about 150 words per minute.

| Time | Do this on the screen | Speech |
| --- | --- | --- |
| 0:00 | Show your face, or the dashboard with free printers | "You send a document to print..." |
| 0:10 | Stay on the dashboard. Move the mouse over a queue, then over its printers | "RabbitMQ solves this with a queue. Think of a kitchen..." |
| 0:29 | Press **Send a job that always jams**, then **Send 10 mixed jobs** | "I built a print system like that..." |
| 0:42 | In the Colour row, press **+ Job**. Press **Kill** on a colour printer that is printing. Point at "Redelivered" on another card | "This printer is in the middle of a job. I kill it..." |
| 0:56 | Press **Send 10 mixed jobs** twice. Go to the terminal and press Enter. Come back and point at "Waiting" | "Now I restart RabbitMQ itself..." |
| 1:06 | Point at the dead letter queue. Press **Fix & requeue** | "If a job fails three times..." |
| 1:13 | Press **+ Printer** in the Black & white row | "With more users, I add more printers..." |
| 1:20 | Point at "Completed" | "The big thing I learned is this..." |
| 1:28 | Show the GitHub page | "The code is on my GitHub..." |

Good to know:

- After a kill, the job waits until a colour printer is free. That is correct behaviour. For an instant hand-over, kill the printer while another colour printer says "Free".
- RabbitMQ needs some seconds to come back. In my two test runs, the page showed "online" again about 4 and 7 seconds after the command. If the pause feels long, cut it in the video.
- While RabbitMQ is offline, the numbers show the last known state, and the page says so.
- Times in the log are UTC. Times on the dashboard are your local time.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| The page does not open | Run `docker compose ps`. Both services must say "healthy". Then look at `docker compose logs app` |
| "port is already allocated" | Copy `.env.example` to `.env` and change `DASHBOARD_PORT` or `RABBITMQ_UI_PORT` |
| You killed the last printer of a type | Good moment to explain: jobs wait safely. Press **+ Printer** |
| "Too many printers for one laptop" | The limit is 12. Kill one first |
| The job ended before you pressed Kill | Press **+ Job** again. For slower printing, set `PAGE_MS=2000` in `.env` and run `docker compose up -d` |
| "RabbitMQ offline" stays for more than a minute | Run `docker compose up -d` and look at `docker compose logs rabbitmq` |
| The dead letter queue is still empty at 1:06 | The jam job was waiting behind other jobs. Talk a little slower, or send it earlier |
| Everything is messy | `docker compose down -v`, then `docker compose up -d` |

## Backup plan

This command does the kill demo by itself and prints each step. The dashboard shows it live.

```bash
docker compose exec app node src/demo.ts
```
