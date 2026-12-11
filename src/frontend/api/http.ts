import { token } from "@/lib/token";
import ky from "ky";

export const http = ky.create({
  prefixUrl: "/api",
  hooks: {
    beforeRequest: [
      (request) => {
        const tokenStr = token.get();
        if (tokenStr) {
          request.headers.set("Authorization", `Bearer ${tokenStr}`);
        }
      },
    ],
    afterResponse: [
      (request, _options, response) => {
        if (response.status !== 401) return;
        const pathname = new URL(request.url).pathname;
        if (
          pathname === "/api/login" ||
          pathname.startsWith("/api/webauthn/authenticate/")
        )
          return;

        const tokenStr = token.get();
        if (
          !tokenStr ||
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
