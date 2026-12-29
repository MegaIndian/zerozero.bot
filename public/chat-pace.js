// Space out bursts without delaying incoming events (moderation still sees each row).
// Each queued row has a two-second deadline. Share the remaining time between rows.
function createChatPace(reveal, now = () => performance.now()) {
  let gap = 0, last = -Infinity, timer;
  let scheduled = Infinity;
  const queue = [];
  function flush() {
    clearTimeout(timer);
    scheduled = Infinity;
    last = -Infinity;
    if (queue.length) reveal(queue.splice(0).map(item => item.row));
  }
  function schedule(rateChanged = false) {
    if (!queue.length) return;
    let interval = gap;
    for (let i = 0; i < queue.length; i++) {
      interval = Math.min(interval, (queue[i].deadline - last) / (i + 1));
    }
    const due = last + interval;
    // A continuous stream of arrivals must never postpone an already due timer.
    if (!rateChanged && scheduled <= Math.max(due, now())) return;
    clearTimeout(timer);
    scheduled = due;
    timer = setTimeout(() => {
      scheduled = Infinity;
      last = now();
      let count = 1;
      while (count < queue.length && queue[count].deadline <= last) count++;
      reveal(queue.splice(0, count).map(item => item.row));
      schedule();
    }, Math.max(0, Math.ceil(due - now())));
  }
  return {
    flush,
    setRate(rate) {
      gap = rate ? 60000 / rate : 0;
      if (!gap) flush();
      else schedule(true);
    },
    add(row) {
      const time = now();
      if (!gap || (!queue.length && time - last >= gap)) {
        last = time;
        reveal([row]);
      } else {
        row.hidden = true;
        queue.push({ row, deadline: time + 2000 });
        schedule();
      }
    },
  };
}
