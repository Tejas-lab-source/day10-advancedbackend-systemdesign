🚀 Day 10/21 (Advanced Backend & System Design) — RabbitMQ → Distributed Print Job System

Problem: an app sends a job directly to a printer. The printer dies in the middle. The job is gone, and nobody knows.

Without a queue:
App → Printer (dies) → job lost

With a queue:
App → Exchange → Queue → Printer 1 (dies, no ack)
                       → Printer 2 (gets the same job, finishes it)

How it works:

1. The app sends the job to RabbitMQ and waits for a confirm. Only then do we tell the user "accepted".
2. An exchange routes the job by type: colour, black and white, or large format.
3. Each printer takes one job at a time (prefetch 1), so new jobs go to free printers.
4. The printer sends an ack only after the last page. No ack? The job goes back to the queue.
5. A failed job is tried 3 times with a delay. Then it goes to a dead letter queue, where a person can check it.

Definitions:
• Ack: "I finished this job, you can delete it"
• Durable queue: a queue that survives a broker restart
• Dead letter queue: a place for jobs that keep failing
• Idempotent: doing it twice gives the same result as doing it once

The Project:
Node.js, TypeScript, React, RabbitMQ quorum queues, Docker. Each printer is a real process. The Kill button sends SIGKILL, so nothing is faked there. (The paper and the print jobs are simulated.) I also restart RabbitMQ, and the waiting jobs are still there.

Real log lines from my run:
[PRINTER colour-1] Printing job 14813132 "Final year project", 8 pages, attempt 1
[FLEET] Killing printer colour-1 (process 20) with SIGKILL
[PRINTER colour-2] Printing job 14813132 "Final year project", 8 pages, attempt 1 (REDELIVERED by RabbitMQ)
[PRINTER colour-2] Finished job 14813132 "Final year project" and sent the ack

My main lesson: RabbitMQ can deliver a job twice, so every worker must check if the job is already done.

💼 Open to Backend & Distributed Systems opportunities

Code -> https://github.com/Tejas-lab-source/day10-advancedbackend-systemdesign

#RabbitMQ #SystemDesign #BackendDevelopment #DistributedSystems #NodeJS #TypeScript
