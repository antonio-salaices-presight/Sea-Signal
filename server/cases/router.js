// Case API.
//   GET   /cases?days=30   radar cases, newest first, in the app's case shape
//   PATCH /cases/:id       { status?, actionState? } — the analyst's decisions, kept on the server
import express from "express";

export function casesRouter({ cases }) {
  const router = express.Router();
  router.use(express.json());

  router.get("/", (req, res) => res.json({ cases: cases.list(Math.min(90, Number(req.query.days) || 30)) }));

  router.patch("/:id", (req, res) => {
    const c = cases.update(req.params.id, req.body || {});
    c ? res.json(c) : res.status(404).json({ error: "No such case" });
  });

  return { router };
}
