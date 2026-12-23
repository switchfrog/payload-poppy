import config from "../../../payload.config";
import { createPoppyHandlers } from "payload-poppy";
export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = createPoppyHandlers(config).poppy;
