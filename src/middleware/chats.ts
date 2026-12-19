import { Router } from "express";

export const chats = Router();

chats.get("/", (_req, res) => res.sendStatus(501));
chats.get("/:id", (_req, res) => res.sendStatus(501));
chats.post("/", (_req, res) => res.sendStatus(501));
