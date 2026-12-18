let counter = 0;

export function createId(prefix = 'id') {
  counter = (counter + 1) % 100000;
  const rand = Math.random().toString(36).slice(2, 7);
  const time = Date.now().toString(36).slice(-4);
  return `${prefix}_${time}${rand}${counter.toString(36)}`;
}
