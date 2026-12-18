import { Router, type IRouter } from "express";
import { ListDirectoryUsersResponse } from "@workspace/api-zod";
import { listDirectoryUsers, logDirectoryError } from "../lib/directory-store";

const router: IRouter = Router();

router.get("/directory/users", async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q : undefined;

  try {
    const users = await listDirectoryUsers(query);
    res.json(ListDirectoryUsersResponse.parse(users));
  } catch (err) {
    logDirectoryError(err);
    res.status(503).json({
      error: err instanceof Error ? err.message : "Microsoft Graph directory unavailable",
    });
  }
});

export default router;