import { createTogetherHandlers } from "../../src/server/togetherHandlers.js";

export const config = {
  api: {
    bodyParser: false,
  },
};

export default createTogetherHandlers();
