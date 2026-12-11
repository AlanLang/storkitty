import { useEffect, useState } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip";

interface TimeDisplayProps {
  /** 完整时间字符串，格式为 "YYYY-MM-DD HH:mm:ss" */
  timeString: string;
  /** 额外的 CSS 类名 */
  className?: string;
}

const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | undefined;

function subscribeToClock(listener: () => void) {
  clockListeners.add(listener);
  clockTimer ??= setInterval(() => {
    for (const update of clockListeners) update();
  }, 1000);

  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0) {
      clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}

export function TimeDisplay({ timeString, className = "" }: TimeDisplayProps) {
  const [relativeTime, setRelativeTime] = useState(() =>
    formatRelativeTime(timeString)
  );

  useEffect(() => {
    const fileTime = Date.parse(timeString.replace(" ", "T"));
    let nextUpdate = 0;
    const update = () => {
      const now = Date.now();
      if (now < nextUpdate) return;
      setRelativeTime(formatRelativeTime(timeString));
      const elapsed = Math.max(0, now - fileTime);
      const step = elapsed < 60_000 ? 1000 : elapsed < 3_600_000 ? 60_000 : 3_600_000;
      nextUpdate = Math.max(now, fileTime) + step - (elapsed % step);
    };
    update();
    if (!Number.isFinite(fileTime)) return;
    return subscribeToClock(update);
  }, [timeString]);

  const fullTime = formatFullTime(timeString);

  return (
    <TooltipProvider>
      <Tooltip delayDuration={500}>
        <TooltipTrigger asChild>
          <span className={`font-mono ${className}`}>{relativeTime}</span>
        </TooltipTrigger>
        <TooltipContent>
          <p>{fullTime}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * 时间工具函数
 * 用于处理时间格式化和相对时间计算
 */

/**
 * 将时间字符串转换为相对时间显示
 * @param timeString - 格式为 "YYYY-MM-DD HH:mm:ss" 的时间字符串
 * @returns 相对时间字符串，如 "2分钟前"、"1小时前" 等
 */
export function formatRelativeTime(timeString: string): string {
  try {
    // 解析时间字符串为 Date 对象
    const fileTime = new Date(timeString.replace(" ", "T"));
    const now = new Date();
    const diffMs = now.getTime() - fileTime.getTime();
    const diffSeconds = Math.floor(diffMs / 1000);

    if (diffSeconds < 0) {
      return "刚刚"; // 处理未来时间的边界情况
    }

    if (diffSeconds < 60) {
      return diffSeconds === 0 ? "刚刚" : `${diffSeconds}秒前`;
    }

    const diffMinutes = Math.floor(diffSeconds / 60);
    if (diffMinutes < 60) {
      return `${diffMinutes}分钟前`;
    }

    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) {
      return `${diffHours}小时前`;
    }

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) {
      return `${diffDays}天前`;
    }

    const diffMonths = Math.floor(diffDays / 30);
    if (diffMonths < 12) {
      return `${diffMonths}个月前`;
    }

    const diffYears = Math.floor(diffMonths / 12);
    return `${diffYears}年前`;
  } catch (error) {
    console.warn("Failed to parse time string:", timeString, error);
    return timeString; // 解析失败时返回原始字符串
  }
}

/**
 * 格式化完整时间显示（用于 tooltip）
 * @param timeString - 格式为 "YYYY-MM-DD HH:mm:ss" 的时间字符串
 * @returns 格式化的完整时间字符串
 */
export function formatFullTime(timeString: string): string {
  try {
    const date = new Date(timeString.replace(" ", "T"));
    return date.toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch (error) {
    console.warn("Failed to format time string:", timeString, error);
    return timeString; // 格式化失败时返回原始字符串
  }
}
