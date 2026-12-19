import { Router } from "express";

export const messages = Router();

messages.get("/", (_req, res) => res.sendStatus(501));
messages.get("/:id", (_req, res) => res.sendStatus(501));
messages.post("/", (_req, res) => res.sendStatus(501));
messages.put("/:id", (_req, res) => res.sendStatus(501));
