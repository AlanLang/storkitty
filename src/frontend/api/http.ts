import { token } from "@/lib/token";
import ky from "ky";

const requestTokenRevisions = new WeakMap<object, number>();

export const http = ky.create({
  prefixUrl: "/api",
  hooks: {
    beforeRequest: [
      (request, options) => {
        const tokenStr = token.get();
        requestTokenRevisions.set(options, token.revision());
        if (tokenStr) {
          request.headers.set("Authorization", `Bearer ${tokenStr}`);
        } else {
          request.headers.delete("Authorization");
        }
      },
    ],
    afterResponse: [
      (request, options, response) => {
        if (response.status !== 401) return;
        const pathname = new URL(request.url).pathname;
        if (
          pathname === "/api/login" ||
          pathname.startsWith("/api/webauthn/authenticate/") ||
          pathname.startsWith("/api/share/public/")
        )
          return;

        const tokenStr = token.get();
        if (
          !tokenStr ||
          requestTokenRevisions.get(options) !== token.revision() ||
          request.headers.get("Authorization") !== `Bearer ${tokenStr}`
        ) {
          return;
        }
        token.remove();
        if (window.location.pathname !== "/login") {
          window.location.replace("/login");
        }
      },
    ],
  },
});
