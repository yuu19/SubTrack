import type { ApiEvent } from "../../request-context";
import { getUsers } from "../queries";

export const load = async ({ locals: { db } }: ApiEvent) => {
  const users = await getUsers(db);
  return {
    users,
  };
};
