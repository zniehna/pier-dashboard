// Führt Aufgaben strikt nacheinander aus, in der Reihenfolge des Aufrufs (auch wenn eine länger dauert oder fehlschlägt).
// Der Rückgabewert ist das Ergebnis der jeweiligen Aufgabe; ein Fehler blockiert die folgenden nicht.
export function serialQueue() {
  let tail = Promise.resolve();
  return (task) => {
    const run = tail.then(task);
    tail = run.catch(() => {});
    return run;
  };
}
