import { login, loginSchema, type LoginDto } from "@/api/auth/login";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  useFormField,
} from "@/components/ui/form";
import { ThemeSwitch } from "@/components/ui/theme-switch-button";
import { useApp, useSetAppInfo } from "@/hooks/use-app";
import { token } from "@/lib/token";
import { cn } from "@/lib/utils";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { HTTPError } from "ky";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  FingerprintPattern,
  Loader2,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

type KittyMood = "idle" | "shy" | "peek";
type OrbitMode =
  | "idle"
  | "typing"
  | "half"
  | "ready"
  | "loading"
  | "success"
  | "error";

interface OrbitStatus {
  mode: OrbitMode;
  targetLapSec: number;
}

function computeOrbitStatus(params: {
  email: string;
  password: string;
  isLoading: boolean;
  isSuccess: boolean;
  hasError: boolean;
}): OrbitStatus {
  if (params.isLoading) {
    return { mode: "loading", targetLapSec: 0.9 };
  }
  if (params.isSuccess) {
    return { mode: "success", targetLapSec: 0.7 };
  }
  if (params.hasError) {
    return { mode: "error", targetLapSec: 9.0 };
  }

  const trimmedEmail = params.email.trim();
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail);
  const emailScore = emailValid
    ? 0.5
    : Math.min(0.35, (trimmedEmail.length / 12) * 0.35);
  const pwdScore =
    params.password.length >= 5 ? 0.5 : (params.password.length / 5) * 0.42;
  const total = Math.min(1, emailScore + pwdScore);

  if (total <= 0.02) {
    return { mode: "idle", targetLapSec: 11.0 };
  }
  if (total < 0.48) {
    return { mode: "typing", targetLapSec: 7.2 };
  }
  if (total < 0.95) {
    return { mode: "half", targetLapSec: 4.4 };
  }
  return { mode: "ready", targetLapSec: 2.3 };
}

function distDeg(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function StorkittyMark({ mood }: { mood: KittyMood }) {
  return (
    <div
      className="sk-brand-mark flex h-10 w-10 shrink-0 items-center justify-center rounded-[7px] transition-[transform,box-shadow] duration-200 hover:scale-[1.04]"
      style={{
        backgroundColor: "var(--sk-l-teal-soft)",
        border: "1px solid var(--sk-l-teal-border)",
        color: "var(--sk-l-teal)",
      }}
      data-mood={mood}
      aria-hidden="true"
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 10.5V5.6a.6.6 0 0 1 1-.45L9.2 8h5.6L18 5.15a.6.6 0 0 1 1 .45v4.9" />
        <rect x="3.5" y="10" width="17" height="10" rx="3" />
        <line x1="3.5" y1="16.5" x2="20.5" y2="16.5" strokeOpacity="0.32" />
        <circle
          className="sk-kitty-eye sk-kitty-eye-left"
          cx="9"
          cy="13.2"
          r="1.15"
          fill="currentColor"
          stroke="none"
        />
        <circle
          className="sk-kitty-eye sk-kitty-eye-right"
          cx="15"
          cy="13.2"
          r="1.15"
          fill="currentColor"
          stroke="none"
        />
        <path className="sk-kitty-paw" d="M8.5 18.3h7" strokeWidth="1.6" />
      </svg>
    </div>
  );
}

function LoginFormMessage({ className, ...props }: React.ComponentProps<"p">) {
  const { error, formMessageId } = useFormField();
  const body = error ? String(error?.message ?? "") : props.children;

  if (!body) {
    return null;
  }

  return (
    <p
      data-slot="form-message"
      id={formMessageId}
      className={cn(
        "flex items-center gap-1.5 text-xs font-medium animate-in fade-in-0 slide-in-from-top-1 duration-150",
        className,
      )}
      style={{ color: "var(--sk-l-destructive)" }}
      {...props}
    >
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>{body}</span>
    </p>
  );
}

export const Route = createFileRoute("/login")({
  component: RouteComponent,
});

function RouteComponent() {
  const app = useApp();
  if (!app.initialed) {
    return <Navigate to="/setup" />;
  }
  if (app.loggedIn) {
    return <Navigate to="/" />;
  }
  return <LoginForm />;
}

function LoginForm() {
  const app = useApp();
  const navigate = useNavigate();
  const setAppInfo = useSetAppInfo();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<"email" | "password" | null>(
    null,
  );
  const [loginSuccess, setLoginSuccess] = useState(false);
  const [shaking, setShaking] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const crossTlRef = useRef<HTMLSpanElement>(null);
  const crossTrRef = useRef<HTMLSpanElement>(null);
  const crossBrRef = useRef<HTMLSpanElement>(null);
  const crossBlRef = useRef<HTMLSpanElement>(null);
  const navTimerRef = useRef<number | null>(null);
  const shakeTimerRef = useRef<number | null>(null);

  const form = useForm<LoginDto>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const watchedEmail = form.watch("email") ?? "";
  const watchedPassword = form.watch("password") ?? "";
  const hasFieldError = Boolean(
    form.formState.errors.email || form.formState.errors.password,
  );

  const triggerShake = () => {
    setShaking(false);
    if (shakeTimerRef.current !== null) {
      window.clearTimeout(shakeTimerRef.current);
    }
    requestAnimationFrame(() => {
      setShaking(true);
      shakeTimerRef.current = window.setTimeout(() => setShaking(false), 320);
    });
  };

  const completeLogin = (data: {
    token: string;
    user: { id: number; name: string; avatar: string; email: string };
    storages: Array<{ id: number; name: string; path: string; icon?: string }>;
  }) => {
    setLoginSuccess(true);
    setAppInfo({
      user: {
        id: data.user.id,
        name: data.user.name,
        avatar: data.user.avatar,
        email: data.user.email,
      },
      storages: data.storages.map((storage) => ({
        ...storage,
        icon: storage.icon ?? "",
      })),
      loggedIn: true,
    });
    token.set(data.token);
    navTimerRef.current = window.setTimeout(() => {
      navigate({ to: "/" });
    }, 180);
  };

  const { mutate, isPending } = useMutation({
    mutationFn: login,
    onSuccess: completeLogin,
    onError: async (error: unknown) => {
      triggerShake();
      if (error instanceof HTTPError) {
        const msg = (await error.response.text()) || "登录失败，请稍后重试";
        toast.error(msg);
      } else {
        toast.error("登录失败，请稍后重试");
      }
    },
  });

  const passkeyMutation = useMutation({
    mutationFn: async () => {
      const { startPasskeyAuthentication, finishPasskeyAuthentication } =
        await import("@/api/auth/webauthn");
      // Resident Key 模式：不需要传递任何参数
      const { credential, sessionId } = await startPasskeyAuthentication();
      return finishPasskeyAuthentication(credential, sessionId);
    },
    onSuccess: completeLogin,
    onError: (error: unknown) => {
      triggerShake();
      if (error instanceof Error) {
        toast.error(error.message || "通行密钥登录失败");
      } else {
        toast.error("通行密钥登录失败");
      }
    },
  });

  const isBusy = isPending || passkeyMutation.isPending;

  const orbitStatus = computeOrbitStatus({
    email: watchedEmail,
    password: watchedPassword,
    isLoading: isBusy,
    isSuccess: loginSuccess,
    hasError: hasFieldError,
  });

  const orbitConfigRef = useRef({
    status: orbitStatus,
    isDark,
  });
  orbitConfigRef.current = { status: orbitStatus, isDark };

  useEffect(() => {
    return () => {
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
      }
      if (shakeTimerRef.current !== null) {
        window.clearTimeout(shakeTimerRef.current);
      }
    };
  }, []);

  // Continuous 60fps orbital border beam with smooth velocity interpolation
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;

    const cornerDegs = [315, 45, 135, 225];
    const updateCorners = () => {
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      if (w > 0 && h > 0) {
        const tr = (Math.atan2(w / 2, h / 2) * 180) / Math.PI;
        cornerDegs[0] = 360 - tr;
        cornerDegs[1] = tr;
        cornerDegs[2] = 180 - tr;
        cornerDegs[3] = 180 + tr;
      }
    };

    updateCorners();
    const ro = new ResizeObserver(updateCorners);
    ro.observe(card);

    const reducedMotionQuery = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );

    let deg = 345;
    let speed = 360 / 11.0;
    let lastTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const { status, isDark: dark } = orbitConfigRef.current;
      const reduced = reducedMotionQuery.matches;
      const targetSpeed = reduced ? 0 : 360 / status.targetLapSec;

      speed += (targetSpeed - speed) * Math.min(1, dt * 6.5);
      deg = (deg + speed * dt) % 360;

      const isErr = status.mode === "error";
      const isLoading = status.mode === "loading";
      const isSuccess = status.mode === "success";

      const baseColor = isErr
        ? dark
          ? "#f87171"
          : "#dc2626"
        : dark
          ? "#2dd4bf"
          : "#0d9488";
      const headColor = isErr
        ? dark
          ? "#fecaca"
          : "#ef4444"
        : dark
          ? "#ccfbf1"
          : "#0f766e";

      const speedNorm = Math.min(1, Math.max(0, (speed - 32) / 360));
      const arcDeg = 60 + speedNorm * 46;

      card.style.setProperty("--orbit-deg", `${deg.toFixed(2)}deg`);
      card.style.setProperty("--beam-arc", `${arcDeg.toFixed(1)}deg`);
      card.style.setProperty("--beam-color", baseColor);
      card.style.setProperty("--beam-head", headColor);
      card.style.setProperty(
        "--beam-op",
        isErr ? "0.9" : (0.76 + speedNorm * 0.24).toFixed(2),
      );
      card.style.setProperty("--beam2-op", isLoading ? "0.92" : "0");
      card.style.setProperty(
        "--glow-op",
        dark
          ? (0.36 + speedNorm * 0.34).toFixed(2)
          : (0.18 + speedNorm * 0.22).toFixed(2),
      );

      const crossRefs = [
        crossTlRef.current,
        crossTrRef.current,
        crossBrRef.current,
        crossBlRef.current,
      ];
      const secHeadDeg = (deg + 180) % 360;
      crossRefs.forEach((el, idx) => {
        if (!el) return;
        const hit1 = !reduced && distDeg(deg, cornerDegs[idx]) < 14;
        const hit2 =
          !reduced && isLoading && distDeg(secHeadDeg, cornerDegs[idx]) < 14;
        el.classList.toggle("is-hit", !isErr && (hit1 || hit2 || isSuccess));
      });

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el || e.pointerType === "touch") return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    el.style.setProperty("--my", `${e.clientY - rect.top}px`);
    el.style.setProperty("--spot-opacity", "1");
  };

  const handlePointerLeave = () => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty("--spot-opacity", "0");
  };

  const onSubmit = (values: LoginDto) => {
    mutate(values);
  };

  const onInvalid = () => {
    triggerShake();
  };

  const mood: KittyMood =
    focusedField === "password" ? (showPassword ? "peek" : "shy") : "idle";

  const hostLabel =
    typeof window !== "undefined" && window.location.host
      ? window.location.host
      : "storkitty";

  return (
    <div
      ref={stageRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="sk-login-stage relative flex min-h-dvh w-full flex-col overflow-x-hidden select-none"
    >
      {/* Architectural Grid + Cursor Spotlight + Top Ambient Glow */}
      <div
        className="sk-login-grid-base pointer-events-none fixed inset-0"
        aria-hidden="true"
      />
      <div
        className="sk-login-grid-lit pointer-events-none fixed inset-0"
        aria-hidden="true"
      />
      <div
        className="sk-login-ambient-top pointer-events-none fixed top-[-120px] left-1/2 h-[260px] w-[560px] -translate-x-1/2"
        aria-hidden="true"
      />
      <div
        className="sk-login-vignette pointer-events-none fixed inset-0"
        aria-hidden="true"
      />

      {/* Top Instance Status Bar */}
      <header
        className="relative z-10 flex items-center justify-between px-4 py-3 sm:px-6"
        style={{
          borderBottom: "1px solid var(--sk-l-border)",
          backgroundColor:
            "color-mix(in srgb, var(--sk-l-bg) 84%, transparent)",
          backdropFilter: "blur(8px)",
        }}
      >
        <div
          className="flex min-w-0 items-center gap-2.5 font-mono text-xs"
          style={{ color: "var(--sk-l-muted-fg)" }}
        >
          <span
            className="relative inline-flex h-2 w-2 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <span
              className="sk-login-beacon-ring absolute inset-[-3px] rounded-full"
              style={{ border: "1.5px solid var(--sk-l-teal)" }}
            />
            <span
              className="h-[7px] w-[7px] rounded-full"
              style={{ backgroundColor: "var(--sk-l-teal)" }}
            />
          </span>
          <span className="truncate">{hostLabel}</span>
          {app.version && (
            <>
              <span className="opacity-40">/</span>
              <span className="shrink-0 tabular-nums">v{app.version}</span>
            </>
          )}
        </div>

        <div
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[6px] transition-colors"
          style={{
            border: "1px solid var(--sk-l-border)",
            backgroundColor: "var(--sk-l-card)",
          }}
        >
          <ThemeSwitch className="h-8 w-8 rounded-[6px]" />
        </div>
      </header>

      {/* Main Centered Sharp Architectural Frame */}
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div
          ref={cardRef}
          className={cn(
            "sk-login-card relative w-full max-w-[400px] select-text",
            focusedField !== null && "is-focused",
            loginSuccess && "is-success",
            shaking && "sk-login-shake",
          )}
          style={{
            backgroundColor: "var(--sk-l-card)",
            border: "1px solid var(--sk-l-border)",
            boxShadow: "var(--sk-l-shadow)",
          }}
        >
          {/* Continuous 1px Orbital Border Light Beam */}
          <div className="sk-login-orbit-glow" aria-hidden="true" />
          <div className="sk-login-orbit-ring" aria-hidden="true" />
          <div className="sk-login-orbit-success" aria-hidden="true" />

          {/* Exact 90° Vertex Crosshairs */}
          <span
            ref={crossTlRef}
            className="sk-login-cross tl"
            aria-hidden="true"
          />
          <span
            ref={crossTrRef}
            className="sk-login-cross tr"
            aria-hidden="true"
          />
          <span
            ref={crossBlRef}
            className="sk-login-cross bl"
            aria-hidden="true"
          />
          <span
            ref={crossBrRef}
            className="sk-login-cross br"
            aria-hidden="true"
          />

          {/* Card Header */}
          <div
            className="flex items-center gap-3.5 px-5 py-[18px] sm:px-6 sm:py-5"
            style={{ borderBottom: "1px solid var(--sk-l-border)" }}
          >
            <StorkittyMark mood={mood} />
            <div className="min-w-0">
              <h1
                className="truncate text-base font-semibold tracking-tight"
                style={{ color: "var(--sk-l-fg)" }}
              >
                登录 Storkitty
              </h1>
              <p
                className="mt-0.5 truncate text-[12.5px]"
                style={{ color: "var(--sk-l-muted-fg)" }}
              >
                访问您的私有文件空间
              </p>
            </div>
          </div>

          {/* Card Form Body */}
          <div className="px-5 py-5 sm:px-6 sm:py-6">
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit(onSubmit, onInvalid)}
                className="flex flex-col gap-4"
                noValidate
              >
                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem className="gap-1.5">
                      <FormLabel
                        className="text-[12.5px] font-medium"
                        style={{ color: "var(--sk-l-fg)" }}
                      >
                        邮箱
                      </FormLabel>
                      <FormControl>
                        <input
                          type="email"
                          inputMode="email"
                          autoComplete="username webauthn"
                          placeholder="name@example.com"
                          disabled={isBusy}
                          aria-invalid={Boolean(form.formState.errors.email)}
                          className="sk-login-input h-11 w-full rounded-[6px] px-3 text-base sm:h-10 sm:text-sm disabled:cursor-not-allowed disabled:opacity-60"
                          {...field}
                          onFocus={() => setFocusedField("email")}
                          onBlur={() => {
                            field.onBlur();
                            setFocusedField((prev) =>
                              prev === "email" ? null : prev,
                            );
                          }}
                        />
                      </FormControl>
                      <LoginFormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem className="gap-1.5">
                      <FormLabel
                        className="text-[12.5px] font-medium"
                        style={{ color: "var(--sk-l-fg)" }}
                      >
                        密码
                      </FormLabel>
                      <FormControl>
                        <div className="relative flex items-center">
                          <input
                            type={showPassword ? "text" : "password"}
                            autoComplete="current-password"
                            placeholder="请输入密码"
                            disabled={isBusy}
                            aria-invalid={Boolean(
                              form.formState.errors.password,
                            )}
                            className="sk-login-input h-11 w-full rounded-[6px] pr-10 pl-3 text-base sm:h-10 sm:text-sm disabled:cursor-not-allowed disabled:opacity-60"
                            {...field}
                            onFocus={() => setFocusedField("password")}
                            onBlur={() => {
                              field.onBlur();
                              setFocusedField((prev) =>
                                prev === "password" ? null : prev,
                              );
                            }}
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? "隐藏密码" : "显示密码"}
                            className="absolute right-1 flex h-8 w-8 items-center justify-center rounded-[5px] transition-colors"
                            style={{ color: "var(--sk-l-muted-fg)" }}
                          >
                            {showPassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </FormControl>
                      <LoginFormMessage />
                    </FormItem>
                  )}
                />

                <button
                  type="submit"
                  disabled={isBusy}
                  className={cn(
                    "sk-login-submit group mt-1 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-[6px] text-sm font-semibold tracking-wide focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-75 sm:h-[41px] sm:text-[13.5px]",
                    loginSuccess && "is-success",
                  )}
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>正在验证...</span>
                    </>
                  ) : loginSuccess ? (
                    <>
                      <Check className="h-4 w-4" />
                      <span>验证通过</span>
                    </>
                  ) : (
                    <>
                      <span>登录</span>
                      <ArrowRight className="h-3.5 w-3.5 opacity-75 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:opacity-100" />
                    </>
                  )}
                </button>
              </form>
            </Form>
          </div>

          {/* Passkey Single-Line Bottom Bar */}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => passkeyMutation.mutate()}
            className="sk-login-passkey-row group flex w-full items-center justify-between gap-2.5 px-5 py-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] disabled:cursor-not-allowed disabled:opacity-65 sm:px-6 sm:py-[13px]"
            style={{ color: "var(--sk-l-fg)" }}
          >
            <span className="inline-flex items-center gap-2.5 whitespace-nowrap text-[13px] font-medium">
              <span
                className="sk-login-pk-icon inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] transition-[box-shadow,border-color] duration-200"
                style={{
                  backgroundColor: "var(--sk-l-card)",
                  border: "1px solid var(--sk-l-border)",
                  color: "var(--sk-l-teal)",
                }}
              >
                {passkeyMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FingerprintPattern className="h-4 w-4" />
                )}
              </span>
              <span>
                {passkeyMutation.isPending
                  ? "正在验证通行密钥..."
                  : "使用通行密钥登录"}
              </span>
            </span>
            <ChevronRight
              className="h-4 w-4 shrink-0 transition-[transform,color] duration-150 group-hover:translate-x-0.5"
              style={{ color: "var(--sk-l-muted-fg)" }}
            />
          </button>
        </div>
      </main>
    </div>
  );
}
