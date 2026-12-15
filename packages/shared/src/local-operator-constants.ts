// Browser-safe names shared by the local board's server and its pages.
/** Header the board's own pages send; only that origin can read the token. */
export const LOCAL_OPERATOR_HEADER = "x-paperclip-local-operator";
/** Plugin socket query parameter carrying the same token. The live-events socket refuses it. */
export const LOCAL_OPERATOR_SOCKET_PARAM = "operator";
/**
 * WebSocket subprotocol the board page offers on its live-events socket. It
 * also offers `<protocol>.<token>`, which carries the token in the
 * `Sec-WebSocket-Protocol` header rather than the URL; the server selects the
 * bare name, so the token is never echoed back.
 */
export const LOCAL_OPERATOR_SOCKET_PROTOCOL = "gsam.local-operator";
/** URL fragment the sign-in redirect uses to hand the token to the board page. */
export const LOCAL_OPERATOR_FRAGMENT_KEY = "paperclip-local-operator";
