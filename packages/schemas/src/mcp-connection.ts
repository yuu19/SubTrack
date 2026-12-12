import { z } from "zod";

export const mcpConnectionSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("disconnected") }),
  z.object({
    status: z.enum(["connected", "reconnect_required"]),
    permissions: z.array(z.enum(["mcp:profile", "mcp:preview", "mcp:create"])),
  }),
]);
