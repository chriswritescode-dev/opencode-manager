import { z } from "zod";
import { LOCAL_OPENCODE_SERVER_ID } from "./opencode-servers";

export const SessionPinSchema = z.object({
  sessionId: z.string(),
  directory: z.string(),
  serverId: z.string().min(1).default(LOCAL_OPENCODE_SERVER_ID),
  pinnedAt: z.number(),
});

export const ToggleSessionPinRequestSchema = z.object({
  sessionId: z.string().min(1),
  directory: z.string().min(1),
  serverId: z.string().min(1).default(LOCAL_OPENCODE_SERVER_ID),
  pinned: z.boolean(),
});

export type SessionPin = z.infer<typeof SessionPinSchema>;
export type ToggleSessionPinRequest = z.input<typeof ToggleSessionPinRequestSchema>;
