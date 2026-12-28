# RabbitMQ, from zero

## 1. The problem

Think of a restaurant kitchen. A waiter takes an order and shouts it to a cook. The cook is busy and does not hear it. Or the cook hears it, starts, and then goes home sick. In both cases the order is lost, and nobody knows.

Software has the same problem. An app sends a print job directly to a printer:

- If the printer is busy, the app must wait.
- If the printer is off, the app gets an error.
- If the printer dies in the middle, the job is gone.
- If 500 people print at once, everything breaks at the same moment.

## 2. The simple idea

The waiter writes the order on a slip and puts it on a board.
A free cook takes one slip and starts to cook.
The slip is thrown away only when the food is ready.
If the cook leaves early, the slip goes back on the board for another cook.

The board is a **queue**. RabbitMQ is the program that looks after the board. Such a program is called a **message broker**: it stands between the apps that send work and the apps that do the work.

## 3. How it works, step by step

First, the words:

| Word | Meaning | In the kitchen | In our project |
| --- | --- | --- | --- |
| **Message** | A small piece of data | The order slip | One print job as JSON |
| **Producer** | The program that sends messages | The waiter | The API |
| **Exchange** | Receives messages and decides where they go. It stores nothing | The person who sorts the slips | `print.jobs` |
| **Routing key** | A label on the message | "Pizza" or "Salad" | `colour`, `bw`, `large` |
| **Queue** | Stores messages until someone takes them | The board | `print.colour`, `print.bw`, `print.large` |
| **Binding** | A rule that connects an exchange to a queue | "Pizza slips go on board 1" | key `colour` goes to queue `print.colour` |
| **Consumer** | The program that takes messages and does the work | The cook | A printer process |
| **Acknowledgement (ack)** | "I finished this message. You can delete it" | Throwing the slip away | Sent after the last page |

A producer always sends to an exchange, never straight to a queue. (Some tutorials seem to send to a queue. They use a built-in "default exchange", which routes by queue name.) Common exchange types:

- **direct**: the routing key must be exactly the same as the binding key. We use this one.
- **topic**: the binding can contain wildcards, for example `print.*.urgent`.
- **fanout**: every bound queue gets a copy. The key is ignored.

We chose direct because a job has only one property that decides the route: its type. If we also had to route by office or by priority, topic would be the better choice.

```mermaid
sequenceDiagram
  participant A as API (producer)
  participant X as Exchange print.jobs
  participant Q as Queue print.colour
  participant P1 as Printer colour-1
  participant P2 as Printer colour-2

  A->>X: publish job, routing key "colour"
  X->>Q: the binding matches, store it on disk
  Q-->>A: confirm: "I have it safely"
  Q->>P1: deliver the job (now "unacknowledged")
  Note over P1: printing page 1, 2, 3...
  Note over P1: KILLED
  Note over Q: connection closed, no ack came,<br/>so the job is ready again
  Q->>P2: deliver again (redelivered = true)
  Note over P2: prints all pages
  P2-->>Q: ack
  Note over Q: now the job is deleted
```

Now the main ideas, one by one.

**Acknowledgements.** When RabbitMQ gives a message to a printer, it does not delete it. The message becomes "unacknowledged": it is hidden from the other printers, but still stored. The ack deletes it. If the connection closes before the ack, RabbitMQ makes the message available again. RabbitMQ does not need to know *why* the printer is gone.

There is no ack for "I started". So send the ack at the end of the work, not at the beginning.

**Competing consumers.** Several printers listen to the same queue. Each message goes to only one of them at a time. This is how the work is shared. To go faster, add printers.

**Prefetch and fair dispatch.** Without a limit, RabbitMQ pushes many messages to a consumer at once. One printer could hold 10 jobs while a new printer has nothing to do. **Prefetch** is the maximum number of unacknowledged messages a consumer may hold. With prefetch 1, a printer gets a new job only after the ack for the old one. So the next job always goes to a free printer. This is called **fair dispatch**.

**Durability.** "Durable" means "survives a broker restart". You need two things: a **durable queue** (the board survives) and **persistent messages** (the slips survive). If the queue is durable but the messages are not persistent, a classic queue comes back empty after a restart. A quorum queue (see section 4) always writes messages to disk. We still mark them persistent, because it is a good habit and works with every queue type.

**Publisher confirms.** An ack protects the way from the queue to the printer. But the way from the API to the queue also needs protection. A **publisher confirm** is the answer "I have stored your message safely". Our API says "accepted" to the user only after this confirm.

**Dead letter exchange (DLX).** Some jobs can never succeed. A **dead letter** is a message that the queue removes for a special reason: a consumer rejected it, its time ran out, or it was delivered too many times. If the queue has a dead letter exchange, the message goes there and not into the trash. We send it on to the queue `print.dead-letters`, where a person can look at it.

## 4. How our code does it

**Create the exchanges, queues and bindings** (`backend/src/topology.ts`):

```ts
await channel.assertExchange(EXCHANGES.jobs, 'direct', { durable: true });
```

```ts
await channel.bindQueue(queueFor(type), EXCHANGES.jobs, type);
```

"Assert" means: create it if it does not exist. Every process does this at start-up, so the start order does not matter.

**Quorum queues.** Each print queue has the argument `'x-queue-type': 'quorum'`. RabbitMQ has two common queue types:

- **Classic queue**: lives on one server. It is still the default type.
- **Quorum queue**: can keep copies on several servers. A **quorum** is a majority, for example 2 of 3. A message is confirmed only when a majority has it on disk.

We use quorum queues because a print job must not be lost. They also count failed deliveries and have a safer way to move dead letters. Older versions could copy classic queues to other servers ("mirrored queues"), but RabbitMQ 4 removed that. Quorum queues are the replacement.

Be honest about one thing: our demo has one server, so there is only one copy. We get the disk safety, but not the protection against a lost server.

**Publish and wait for the confirm** (`backend/src/publisher.ts`):

```ts
persistent: true, // store on disk, not only in memory
mandatory: true,
```

`mandatory` finds a hidden problem. If no queue matches the routing key, RabbitMQ throws the message away and *still confirms it*. With `mandatory`, it first sends the message back to us, and we report an error.

**Take one job at a time, with manual acks** (`backend/src/printer.ts`):

```ts
await channel.prefetch(1);
```

```ts
{ noAck: false }, // manual acknowledgements
```

**Print, save a receipt, then ack** (`backend/src/printer.ts`):

```ts
await receipts.save({ job, printer: name, finishedAt: new Date().toISOString() });
// Only now, with the work done and saved, do we tell RabbitMQ to delete the message.
channel.ack(message);
```

**Retry with a delay** (`backend/src/printer.ts`, `backend/src/topology.ts`). When the paper jams:

1. The printer publishes the job to the exchange `print.retry`, with the header `x-attempt` increased by 1 and a time to live (**TTL**) of 5 seconds. It waits for the confirm.
2. Then it acks the old message.
3. The job waits in `print.retry-wait`. Nobody consumes this queue.
4. After 5 seconds the TTL ends. The message becomes a dead letter. The dead letter exchange of this queue is `print.jobs`, so the job goes back to its normal queue.

Why not just reject and requeue it at once? Because the job would fail again and again, many times per second.

RabbitMQ 4.3 and newer can also delay retries by itself (`x-delayed-retry-type`). We use a separate queue because you can *see* the waiting jobs, because it works in older versions too, and because a killed printer's job then returns at once, without any delay.

**Give up after 3 attempts** (`backend/src/printer.ts`):

```ts
channel.nack(message, false, false);
```

A **nack** is a negative ack. The last `false` means "do not requeue". So RabbitMQ sends the job to the dead letter exchange.

**Kill a printer** (`backend/src/printerFleet.ts`):

```ts
return child.kill('SIGKILL');
```

`SIGKILL` cannot be caught by a program. The process stops at once. It cannot send an ack or say goodbye.

**Reconnect** (`backend/src/broker.ts`). The library connects again by itself and calls our `setup` function each time. This is important: **channels** (light connections inside the real connection) and consumers die with the old connection. So we must create them again. A common bug is to reconnect but forget to consume again.

## 5. What happens when things fail

**A printer dies in the middle of a job.** The operating system closes its connection. RabbitMQ sees this at once and makes the job available again. The next free printer starts it from page 1. If the whole machine loses power, nobody closes the connection. For this case there are **heartbeats**: small "are you there?" messages. We ask for a heartbeat of 10 seconds, so RabbitMQ notices after some seconds.

**The broker restarts.** Waiting jobs are on disk, so they come back. Printers lose their connection. They stop their work, because they can no longer ack, and RabbitMQ will give the job to someone. The API refuses new jobs with status 503 and does not pretend that they are safe. Everyone reconnects after a few seconds.

**The API dies.** Jobs are not in the API, so none are lost. In our demo the printers are children of the API, so they stop too, and their jobs go back to the queue. In production, printers would run on their own.

**The confirm does not arrive.** Then the API does not know. Maybe RabbitMQ has the job, maybe not. It answers 503. The caller can send the job again *with the same id*. If both arrive, the second one is skipped.

**A job crashes every printer that takes it.** This is a **poison message**. The printer never reaches our retry code. So we set `x-delivery-limit` to 10. RabbitMQ counts the failed deliveries and moves the job to the dead letter queue by itself.

**A job arrives twice.** Look at this order: the printer finishes the last page, saves the receipt, and dies *before* the ack. RabbitMQ does not know that the work is done. It delivers the job again.

This is called **at-least-once delivery**: a message is delivered one time or more, but not zero times. The other choice is **at-most-once**: ack before the work, and maybe lose the job. "Exactly once" delivery is not possible in general, because an ack can always be lost on the network.

So the worker must be **idempotent**. This means: doing it twice has the same result as doing it once. Our printer checks first:

```ts
if (await receipts.has(job.id)) {
```

A small gap stays. If the printer dies after the last page but *before* it saves the receipt, the job is printed again. We can never make paper and a file change in the same instant. Two copies on paper are better than none.

## 6. Many servers and many users

- **More work:** start more printers on more machines. They connect to the same queue. No other code changes, except the receipts.
- **Receipts:** a shared folder does not work across machines. Use a database table with a unique job id.
- **Broker safety:** run 3 RabbitMQ nodes. Quorum queues then keep 3 copies and continue to work if one node dies. With 2 nodes you gain nothing here: a majority of 2 is 2.
- **Backpressure:** sometimes jobs come in faster than printers can work. The queue grows, and a growing queue only hides the problem. **Backpressure** means telling the sender to slow down. Our queues have a maximum length and the rule `reject-publish`. A full queue refuses the job, the confirm is negative, and the API answers 503. RabbitMQ also stops accepting messages from publishers when its memory or disk is almost full.
- **What to watch:** queue length, age of the oldest job, number of unacknowledged messages, and dead letter queue length. If a queue is always growing, add workers or reduce the input.
- **One queue has a limit.** Each quorum queue has one leader node that does the main work. For very high load, split the work over several queues.
- **Order:** with several printers, jobs do not finish in the order they were sent. A redelivered or retried job is also out of order.

## 7. When to use it, and when not

Use a queue like this when:

- the work can happen later (printing, emails, video conversion, reports)
- the work must not be lost
- workers have different speeds, or come and go

Do not use it when:

- the user needs the answer right now. Use a normal HTTP call
- many different apps must read the same history again and again. Use a log like Kafka
- the app is small and already has a database. A jobs table can be enough

| | RabbitMQ | Apache Kafka | Amazon SQS | Redis with BullMQ | Database jobs table |
| --- | --- | --- | --- | --- | --- |
| Main idea | Broker that routes messages to queues | Log that many apps can read | Queue as a cloud service | Job library on top of Redis | Rows with a status column |
| After the work is done | Message is deleted | Message stays for a set time | Message is deleted | Job is marked as completed | Row is updated |
| Routing rules | Very flexible (exchanges) | You choose a topic and a key | Simple, more with SNS | By queue name | You write it yourself |
| Read old messages again | No (except with its "streams") | Yes | No | No | Yes, if you keep the rows |
| Dead letters | Built in | You usually build it | Built in | Failed jobs are kept | You write it yourself |
| You must run a server | Yes | Yes | No | Yes (Redis) | No, if you have the database already |
| Good for | Tasks and routing | Event streams, very high volume | Tasks on AWS | Node.js background jobs | Small systems |

## 8. Common mistakes and wrong beliefs

1. **"Durable queue means my messages are safe."** The messages must be persistent too, and you must wait for the confirm.
2. **"Ack when I receive the message."** Then a crash loses the job. Ack when the work is done.
3. **"Automatic ack is simpler."** With automatic ack, RabbitMQ deletes the message as soon as it is sent. A crash loses it.
4. **"RabbitMQ gives exactly-once."** No. Expect duplicates and make the worker idempotent.
5. **"A confirm means that a printer did the job."** No. It means that RabbitMQ has the message. Ack and confirm are two different things.
6. **"A confirm means that the message is in a queue."** Not if no binding matched. Use `mandatory`.
7. **"Requeue on every error."** The job fails in an endless fast loop. Use a delay and a limit.
8. **"Nobody needs to look at the dead letter queue."** Then it is only a slow way to lose jobs. Set an alert on it.
9. **"Quorum queues on one server give high availability."** No. You need at least 3 nodes.
10. **"A big queue is good, nothing is lost."** A queue that always grows means the workers are too slow.

## 9. Interview questions

**1. What is the difference between an exchange and a queue?**
An exchange only decides where a message goes. A queue stores it until a consumer acks it. Bindings connect the two.

**2. What happens if a consumer crashes in the middle of a message?**
Its connection closes, and the message has no ack. RabbitMQ puts it back in the queue and delivers it to another consumer with `redelivered = true`.

**3. Why did you use prefetch 1?**
Each job takes several seconds, so a printer should not reserve jobs it cannot start. For very short tasks, a higher value is better, because with 1 the worker waits for the network after every message.

**4. How do you make sure a message is not lost?**
Three parts: confirms on the producer side, a durable queue with persistent messages on the broker, and a manual ack after the work on the consumer side. For the loss of a server, add a 3-node quorum queue.

**5. Why must consumers be idempotent?**
Delivery is at-least-once. If the ack is lost, the same message comes again. I check a stored job id before I print.

**6. How do your retries work?**
The printer publishes the job to a waiting queue with a 5 second TTL. When the time ends, the dead letter exchange of that queue sends it back. After 3 attempts it goes to the dead letter queue.

**7. Classic queue or quorum queue?**
Quorum for important, long-living data: it is replicated and always on disk. Classic for temporary data, or when loss is acceptable and low cost matters more.

**8. RabbitMQ or Kafka?**
RabbitMQ for tasks: one worker does each message, then it is deleted. Kafka for events: many apps read the same log, and they can read it again.

## 10. Read this before recording

1. A queue is a board with order slips between the sender and the workers.
2. The API is the producer. Printers are the consumers.
3. The exchange sorts jobs by type. The queue stores them.
4. A job is deleted only after the ack, and the ack comes after the last page.
5. I kill a printer: no ack, so the job goes to another printer and starts from page 1.
6. Prefetch 1: a printer gets a new job only when it is free.
7. Broker restart: durable queue plus persistent messages, so waiting jobs are still there.
8. A failed job gets 3 attempts, 5 seconds apart, then the dead letter queue.
9. Delivery is at-least-once, so a job may arrive twice, and the worker must be idempotent.
10. For real safety against a lost server, use 3 nodes with quorum queues. My demo has one.
