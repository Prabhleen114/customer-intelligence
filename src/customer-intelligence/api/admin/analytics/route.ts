import { NextResponse, NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import prisma from "@/lib/db";
import { getInternalCustomerIds } from "@/customer-intelligence/lib/intelligence";

export const dynamic = "force-dynamic";

// Eligible non-cancelled/non-failed orders
const COMPLETED_STATUSES = [
  "PAID",
  "PROCESSING",
  "SHIPPED",
  "IN_TRANSIT",
  "DELIVERED",
  "COMPLETED",
];

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();

    const internalCustomerIds = await getInternalCustomerIds();

    const searchParams = req.nextUrl.searchParams;
    const period = searchParams.get("period") || "30d"; // 7d, 30d, 90d, 12m, all
    
    let startDate: Date | undefined;
    const now = new Date();
    
    if (period === "7d") {
      startDate = new Date(now.setDate(now.getDate() - 7));
    } else if (period === "30d") {
      startDate = new Date(now.setDate(now.getDate() - 30));
    } else if (period === "90d") {
      startDate = new Date(now.setDate(now.getDate() - 90));
    } else if (period === "12m") {
      startDate = new Date(now.setFullYear(now.getFullYear() - 1));
    }

    const dateFilter = startDate ? { gte: startDate } : undefined;
    const customerExclusion = internalCustomerIds.length > 0 ? { notIn: internalCustomerIds } : undefined;

    // 1. Overall KPIs - Registration vs Orders
    const [newRegistrations, allRegistrations, periodOrdersAgg, allCustomerOrderStats] = await Promise.all([
      prisma.cICustomer.count({
        where: { role: "CUSTOMER", deletedAt: null, externalCustomerId: customerExclusion, createdAt: dateFilter },
      }),
      prisma.cICustomer.count({
        where: { role: "CUSTOMER", deletedAt: null, externalCustomerId: customerExclusion },
      }),
      prisma.cIOrder.aggregate({
        _sum: { totalInr: true },
        _count: { externalOrderId: true },
        where: {
          status: { in: COMPLETED_STATUSES },
          isSynthetic: false,
          externalCustomerId: customerExclusion,
          createdAt: dateFilter,
        },
      }),
      prisma.cIOrder.groupBy({
        by: ["externalCustomerId"],
        _count: { externalOrderId: true },
        _sum: { totalInr: true },
        _max: { createdAt: true },
        _min: { createdAt: true },
        where: {
          status: { in: COMPLETED_STATUSES },
          isSynthetic: false,
          externalCustomerId: internalCustomerIds.length > 0
            ? { not: null, notIn: internalCustomerIds }
            : { not: null },
        },
      }),
    ]);

    const activeCustomersLifetime = allCustomerOrderStats.length;
    const neverPurchased = Math.max(0, allRegistrations - activeCustomersLifetime);

    let newCustomersCount = 0;
    let countNewSegment = 0;
    let countActiveRepeatSegment = 0;
    let countAtRiskSegment = 0;
    let countInactiveSegment = 0;
    const countNeverPurchased = neverPurchased;

    let activeCustomersInPeriod = 0;
    let repeatCustomersCount = 0;
    const currentTime = Date.now();

    for (const stats of allCustomerOrderStats) {
      const firstOrderTime = stats._min.createdAt ? stats._min.createdAt.getTime() : 0;
      const lastOrderTime = stats._max.createdAt ? stats._max.createdAt.getTime() : 0;
      const orderCount = stats._count.externalOrderId;

      const recencyDays = Math.floor((currentTime - lastOrderTime) / (1000 * 3600 * 24));
      const daysSinceFirst = Math.floor((currentTime - firstOrderTime) / (1000 * 3600 * 24));

      if (!startDate || firstOrderTime >= startDate.getTime()) {
        newCustomersCount++;
      }
      if (!startDate || lastOrderTime >= startDate.getTime()) {
        activeCustomersInPeriod++;
      }
      if (orderCount >= 2) {
        repeatCustomersCount++;
      }

      if (recencyDays > 90) {
        countInactiveSegment++;
      } else if (recencyDays > 60) {
        countAtRiskSegment++;
      } else if (daysSinceFirst <= 30) {
        countNewSegment++;
      } else {
        countActiveRepeatSegment++;
      }
    }

    const totalRevenue = Math.round(Number(periodOrdersAgg._sum.totalInr || 0) * 100);
    const totalOrders = periodOrdersAgg._count.externalOrderId;
    const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;
    const ordersPerCustomer = activeCustomersInPeriod > 0 ? totalOrders / activeCustomersInPeriod : 0;
    const repeatPurchaseRate = activeCustomersLifetime > 0 ? (repeatCustomersCount / activeCustomersLifetime) * 100 : 0;

    // 3. Charts: Revenue & Orders over time
    const orders = await prisma.cIOrder.findMany({
      where: {
        status: { in: COMPLETED_STATUSES },
        isSynthetic: false,
        externalCustomerId: customerExclusion,
        createdAt: dateFilter,
      },
      select: { totalInr: true, createdAt: true, externalCustomerId: true },
      orderBy: { createdAt: "asc" },
    });

    const chartDataMap = new Map<string, { date: string; revenue: number; orders: number; uniqueCustomers: Set<string> }>();
    const isDaily = period === "7d" || period === "30d" || period === "90d";

    for (const o of orders) {
      const dateKey = isDaily
        ? o.createdAt.toISOString().split("T")[0]
        : o.createdAt.toISOString().substring(0, 7);

      if (!chartDataMap.has(dateKey)) {
        chartDataMap.set(dateKey, { date: dateKey, revenue: 0, orders: 0, uniqueCustomers: new Set() });
      }
      const point = chartDataMap.get(dateKey)!;
      point.revenue += Math.round(Number(o.totalInr) * 100);
      point.orders += 1;
      if (o.externalCustomerId) point.uniqueCustomers.add(o.externalCustomerId);
    }

    const chartData = Array.from(chartDataMap.values()).map((p) => ({
      date: p.date,
      revenue: p.revenue,
      orders: p.orders,
      activeCustomers: p.uniqueCustomers.size,
    }));

    return NextResponse.json({
      kpis: {
        newRegistrations,
        allRegistrations,
        activeCustomersInPeriod,
        activeCustomersLifetime,
        newCustomersCount,
        repeatCustomersCount,
        totalRevenue,
        avgOrderValue,
        ordersPerCustomer,
        repeatPurchaseRate,
      },
      segments: {
        new: countNewSegment,
        activeRepeat: countActiveRepeatSegment,
        inactive: countInactiveSegment,
        atRisk: countAtRiskSegment,
        neverPurchased: countNeverPurchased,
      },
      chartData,
    });
  } catch (err: any) {
    console.error("[Intelligence Analytics API Error]:", err);
    return NextResponse.json({ error: "Failed to fetch analytics" }, { status: 500 });
  }
}
