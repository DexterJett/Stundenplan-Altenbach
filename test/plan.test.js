const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const plan = require("../plan.js");
const vault = require("../vault.js");

const {
  PEOPLE,
  DAYS,
  clonePlan,
  personHours,
  formatPersonLoad,
  findDayGaps,
  formatGaps,
  formatWhatsApp,
  startOfWeek,
  addDays,
  toDateId,
  formatRange,
  weekRelation,
  validateShifts,
  isPlan,
  sanitizePlan,
  shiftsEqual,
  plansEqual,
  encryptJson,
  decryptJson,
} = plan;

function blankDays() {
  return Object.fromEntries(DAYS.map((day) => [day.id, []]));
}

function samplePlan() {
  const schedule = {};
  for (const person of PEOPLE) schedule[person.id] = blankDays();
  schedule.seferina.sun = [{ start: "09:00", end: null }];
  schedule.seferina.tue = [{ start: "09:00", end: "12:00" }];
  schedule.miki.mon = [{ start: "11:00", end: "15:00" }];
  schedule.miki.wed = [{ start: "13:00", end: "22:00" }];
  return schedule;
}

test("Stunden zählen offene Schichten nicht als feste Zeit", () => {
  const schedule = samplePlan();
  assert.equal(personHours(schedule, "seferina").open, 1);
  assert.equal(personHours(schedule, "seferina").minutes, 180);
  assert.equal(formatPersonLoad(schedule, "seferina"), "3 Std. + 1× bis Ende");
  assert.equal(formatPersonLoad(schedule, "miki"), "13 Std.");
  assert.equal(personHours(schedule, "miki").open, 0);
});

test("eine Lücke gibt es nur, wenn niemand da ist", () => {
  const schedule = samplePlan();
  assert.equal(formatGaps(findDayGaps(schedule, "tue")), "12:00–22:00");
  schedule.miki.tue = [{ start: "12:00", end: "22:00" }];
  assert.deepEqual(findDayGaps(schedule, "tue"), []);
  assert.deepEqual(findDayGaps(schedule, "sun"), []);
});

test("WhatsApp-Text nennt frei und Ende", () => {
  const text = formatWhatsApp(samplePlan(), { title: "Test" });
  assert.match(text, /^Stundenplan Küche Altenbach\nTest\n\nMontag\n/);
  assert.match(text, /Sonntag\nMiki: frei\nSeferina: 09:00–Ende\n\nEnde = Schlusszeit offen$/);
  assert.match(text, /Ende = Schlusszeit offen/);
});

test("Woche beginnt am Montag und endet am Sonntag", () => {
  const saturday = new Date(2026, 8, 26);
  const sunday = new Date(2026, 8, 27);
  const monday = startOfWeek(saturday);
  assert.equal(toDateId(monday), "2026-09-21");
  assert.equal(toDateId(startOfWeek(sunday)), "2026-09-21");
  assert.equal(monday.getDay(), 1);
  assert.equal(formatRange(monday), "21.–27. September 2026");
  assert.equal(weekRelation(monday, saturday), "Diese Woche");
  assert.equal(weekRelation(monday, sunday), "Diese Woche");
  assert.equal(weekRelation(addDays(monday, 7), saturday), "Nächste Woche");
  assert.equal(formatRange(addDays(monday, 7)), "28. September – 4. Oktober 2026");
  assert.deepEqual(DAYS.map((day) => day.short), ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]);
});

test("ungültige Schichten werden erkannt", () => {
  assert.deepEqual(validateShifts([{ start: "16:00", end: "13:00" }]), ["Das Ende muss nach dem Anfang liegen."]);
  assert.deepEqual(
    validateShifts([
      { start: "10:00", end: "16:00" },
      { start: "15:00", end: "18:00" },
    ]),
    ["Schichten dürfen sich nicht überschneiden."],
  );
  assert.deepEqual(validateShifts([{ start: "10:00", end: null }]), []);

  const schedule = samplePlan();
  const broken = clonePlan(schedule);
  delete broken.seferina;
  assert.equal(isPlan(broken), false);
  assert.equal(isPlan(schedule), true);

  const reversed = clonePlan(schedule);
  reversed.seferina.tue = [
    { start: "12:00", end: "15:00" },
    { start: "09:00", end: "12:00" },
  ];
  schedule.seferina.tue = [
    { start: "09:00", end: "12:00" },
    { start: "12:00", end: "15:00" },
  ];
  assert.equal(shiftsEqual(reversed.seferina.tue, schedule.seferina.tue), true);
  assert.equal(plansEqual(sanitizePlan(reversed), schedule), true);
});

test("falsches Passwort öffnet den Tresor nicht", async () => {
  const sealed = await encryptJson({ standard: samplePlan() }, "richtig");
  const opened = await decryptJson(sealed, "richtig");
  assert.equal(isPlan(opened.standard), true);
  await assert.rejects(() => decryptJson(sealed, "falsch"));
});

test("Urlaub bleibt ohne Stunden und ist nicht frei", () => {
  const schedule = samplePlan();
  plan.setAbsence(schedule, "miki", "sun", "urlaub");
  assert.equal(plan.readAbsence(schedule, "miki", "sun"), "urlaub");
  assert.equal(plan.formatShiftList([], "urlaub"), "Urlaub");
  assert.equal(personHours(schedule, "miki").minutes, 780);
  const text = formatWhatsApp(schedule, { title: "Test", dayNotes: { mon: "  Markt  " } });
  assert.match(text, /Montag\nMarkt\n/);
  assert.match(text, /Sonntag\nMiki: Urlaub\nSeferina: 09:00–Ende\n\nEnde = Schlusszeit offen$/);
  const off = clonePlan(schedule);
  plan.setAbsence(off, "miki", "sun", null);
  assert.equal(plansEqual(schedule, off), false);
  const withShift = clonePlan(schedule);
  withShift.miki.sun = [{ start: "10:00", end: "12:00" }];
  assert.equal(plan.readAbsence(sanitizePlan(withShift), "miki", "sun"), null);
  const notes = plan.sanitizeDayNotes({ mon: " Markt ", tue: "x".repeat(80), fri: 4 });
  assert.equal(notes.mon, "Markt");
  assert.equal(notes.tue.length, plan.DAY_NOTE_MAX);
  assert.equal(notes.fri, "");
  assert.equal(plan.dayNotesEqual({ mon: " Markt " }, { mon: "Markt" }), true);
  const presets = plan.sanitizePresets([
    { label: "Sommer", shifts: [], absence: "urlaub" },
    { label: "Mit Zeit", shifts: [{ start: "10:00", end: "12:00" }], absence: "urlaub" },
  ]);
  assert.equal(presets[0].absence, "urlaub");
  assert.equal(presets[1].absence, undefined);
});

test("eigene Schnellwahlen behalten nur gültige Zeiten", () => {
  const presets = plan.sanitizePresets([
    { id: "a", label: "  Früh kurz  ", shifts: [{ start: "10:00", end: "13:00" }] },
    { label: "früh kurz", shifts: [{ start: "11:00", end: "12:00" }] },
    { label: "kaputt", shifts: [{ start: "16:00", end: "10:00" }] },
    { label: "   ", shifts: [] },
    { label: "Offen", shifts: [{ start: "10:00", end: null }] },
  ]);
  assert.equal(presets.length, 2);
  assert.equal(presets[0].label, "Früh kurz");
  assert.deepEqual(presets[0].shifts, [{ start: "10:00", end: "13:00" }]);
  assert.equal(presets[1].label, "Offen");
  assert.equal(presets[1].shifts[0].end, null);
});

test("der veröffentlichte Tresor enthält den Plan nicht im Klartext", () => {
  const source = fs.readFileSync(require.resolve("../vault.js"), "utf8");
  assert.equal(vault.v, 1);
  assert.equal(typeof vault.data, "string");
  for (const secret of ["10:00", "18:30", "22:00", "Seferina", "Ende", "Alex"]) {
    assert.equal(source.includes(secret), false, secret);
  }
});

test("Alex gehört nicht mehr zum Team", () => {
  assert.deepEqual(PEOPLE.map((person) => person.name), ["Miki", "Seferina"]);
  for (const file of ["../index.html", "../plan.js", "../styles.css", "../app.js", "../README.md"]) {
    const source = fs.readFileSync(require.resolve(file), "utf8");
    assert.equal(/\balex\b/i.test(source), false, file);
  }
});
