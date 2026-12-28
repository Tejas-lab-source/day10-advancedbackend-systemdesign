// Prints lines like: 14:03:07 [RABBITMQ] Connected
export function createLogger(tag: string) {
  return (message: string) => {
    const time = new Date().toISOString().slice(11, 19);
    console.log(`${time} [${tag}] ${message}`);
  };
}
