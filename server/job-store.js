import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export function createJobStore(filePath = process.env.JOB_STORE_PATH || new URL("../data/jobs.json", import.meta.url)) {
  let jobs = new Map();
  let writeQueue = Promise.resolve();
  const target = filePath instanceof URL ? filePath : String(filePath);

  async function persist() {
    const directory = target instanceof URL ? new URL(".", target) : dirname(target);
    const temporary = target instanceof URL
      ? new URL(`./jobs.${randomUUID()}.tmp`, target)
      : `${target}.${randomUUID()}.tmp`;
    await mkdir(directory, { recursive: true });
    const serialized = JSON.stringify([...jobs.entries()], null, 2);
    await writeFile(temporary, serialized, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, target);
  }

  async function init() {
    try {
      const raw = await readFile(target, "utf8");
      const entries = JSON.parse(raw);
      if (!Array.isArray(entries)) throw new Error("Job store file has an invalid format.");
      jobs = new Map(entries.filter((entry) =>
        Array.isArray(entry) && typeof entry[0] === "string" &&
        entry[1] && typeof entry[1].providerTaskId === "string"
      ));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await persist();
    }
  }

  function save() {
    writeQueue = writeQueue.then(persist);
    return writeQueue;
  }

  return {
    init,
    async create(id, job) {
      jobs.set(id, { ...job });
      await save();
    },
    get(id) {
      const job = jobs.get(id);
      return job ? { ...job } : undefined;
    },
    listForUser(userId) {
      return [...jobs.entries()]
        .filter(([, job]) => job.userId === userId)
        .map(([id, job]) => ({ id, ...job }))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    }
  };
}
