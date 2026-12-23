import config from "../../../payload.config";
import { createPoppyHandlers } from "payload-poppy";

const route = createPoppyHandlers(config).oauth;
const owned = process.env.OAUTH_MODE === "owned";
export const GET = owned ? () => new Response("owned") : route.GET;
export const HEAD = owned ? () => new Response(null) : route.HEAD;
export const { POST, PUT, PATCH, DELETE, OPTIONS } = route;
