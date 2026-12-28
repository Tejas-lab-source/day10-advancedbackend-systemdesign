# Speech

Word count (full version): 230 words
Word count (short version): 91 words

## Full version (about 1.5 minutes)

You send a document to print. The printer dies on page three. So where is your document now? In a simple system, it is just gone.

RabbitMQ solves this with a queue. Think of a kitchen. The waiter puts an order slip on a board. A free cook takes it. The slip is thrown away only when the food is ready. If the cook leaves, the slip goes back on the board.

I built a print system like that. Colour, black and white, and large jobs go to different queues. Each printer is a real process, and it takes one job at a time.

This printer is in the middle of a job. I kill it. It never told RabbitMQ that the job was done, so the job goes back to the queue. Another printer takes it and finishes it.

Now I restart RabbitMQ itself. The waiting jobs are still here, because they were saved on disk. And the printers connect again on their own.

If a job fails three times, it goes to a separate queue, so a person can check it.

With more users, I add more printers. For real safety, I would run three RabbitMQ servers, not one.

The big thing I learned is this. A job may arrive twice, so every worker must be ready for that.

The code is on my GitHub. Thanks for watching.

## Short version (about 30 seconds)

What happens to your print job if the printer dies on page three?

In my project, nothing is lost. Jobs wait in RabbitMQ, and free printers take them one by one. A job is deleted only when the printer says it is done.

So I kill this printer in the middle of a job. The job goes back to the queue, and another printer finishes it.

I can even restart RabbitMQ, and the waiting jobs are still there.

My main lesson: a job may arrive twice, so workers must handle that.
