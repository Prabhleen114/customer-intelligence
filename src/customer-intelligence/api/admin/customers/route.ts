import { NextResponse, NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import prisma from "@/lib/db";
import { getInternalCustomerIds } from "@/customer-intelligence/lib/intelligence";

export const dynamic = "force-dynamic";

const COMPLETED_STATUSES = [
  "PAID",
  "PROCESSING",
  "SHIPPED",
  "IN_TRANSIT",
  "DELIVERED",
  "COMPLETED",
];

const HIGH_VALUE_THRESHOLD_INR = 10000;

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();

    const internalCustomerIds = await getInternalCustomerIds();

    const searchParams = req.nextUrl.searchParams;
    const search = searchParams.get("q")?.trim() || "";
    const segment = searchParams.get("segment") || "all";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = 20;
    const skip = (page - 1) * limit;

    const where: any = {
      role: "CUSTOMER",
      deletedAt: null,
      ...(internalCustomerIds.length > 0 ? { externalCustomerId: { notIn: internalCustomerIds } } : {}),
    };

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search } },
      ];
    }

    if (segment === "repeat") {
      const repeatIds = await prisma.cIOrder.groupBy({
        by: ["externalCustomerId"],
        _count: { externalOrderId: true },
        where: {
          status: { in: COMPLETED_STATUSES },
          isSynthetic: false,
          externalCustomerId: internalCustomerIds.length > 0
            ? { not: null, notIn: internalCustomerIds }
            : { not: null },
        },
        having: { externalOrderId: { _count: { gte: 2 } } },
      });
      where.externalCustomerId = { in: repeatIds.map((r) => r.externalCustomerId!).filter(Boolean) };
    } else if (segment === "never") {
      const activeIds = await prisma.cIOrder.findMany({
        where: { status: { in: COMPLETED_STATUSES }, isSynthetic: false, externalCustomerId: { not: null } },
        distinct: ["externalCustomerId"],
        select: { externalCustomerId: true },
      });
      const excludeAll = Array.from(
        new Set([...internalCustomerIds, ...activeIds.map((a) => a.externalCustomerId!)])
      );
      if (excludeAll.length > 0) {
        where.externalCustomerId = { notIn: excludeAll };
      }
    } else if (segment === "highValue") {
      const highValIds = await prisma.cIOrder.groupBy({
        by: ["externalCustomerId"],
        _sum: { totalInr: true },
        where: {
          status: { in: COMPLETED_STATUSES },
          isSynthetic: false,
          externalCustomerId: internalCustomerIds.length > 0
            ? { not: null, notIn: internalCustomerIds }
            : { not: null },
        },
        having: { totalInr: { _sum: { gt: HIGH_VALUE_THRESHOLD_INR } } },
      });
      where.externalCustomerId = { in: highValIds.map((r) => r.externalCustomerId!).filter(Boolean) };
    }

    const [total, customerRows] = await Promise.all([
      prisma.cICustomer.count({ where }),
      prisma.cICustomer.findMany({
        where,
        take: limit,
        skip,
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const customerIds = customerRows.map((c) => c.externalCustomerId);
    const ordersList = customerIds.length
      ? await prisma.cIOrder.findMany({
          where: {
            externalCustomerId: { in: customerIds },
            status: { in: COMPLETED_STATUSES },
            isSynthetic: false,
          },
          select: { externalOrderId: true, externalCustomerId: true, totalInr: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        })
      : [];

    const ordersByCust = new Map<string, Array<{ id: string; totalPaise: number; createdAt: Date }>>();
    for (const o of ordersList) {
      if (!o.externalCustomerId) continue;
      const list = ordersByCust.get(o.externalCustomerId) || [];
      list.push({
        id: o.externalOrderId,
        totalPaise: Math.round(Number(o.totalInr) * 100),
        createdAt: o.createdAt,
      });
      ordersByCust.set(o.externalCustomerId, list);
    }

    const currentTime = Date.now();
    const customers = customerRows.map((user) => {
      const orders = ordersByCust.get(user.externalCustomerId) || [];
      const mTotalSpent = orders.reduce((sum, o) => sum + o.totalPaise, 0);
      const fTotalOrders = orders.length;
      const firstOrder = orders.length > 0 ? orders[orders.length - 1].createdAt : null;
      const lastOrder = orders.length > 0 ? orders[0].createdAt : null;

      let rRecencyDays = -1;
      if (lastOrder) {
        rRecencyDays = Math.floor((currentTime - lastOrder.getTime()) / (1000 * 3600 * 24));
      }

      let calculatedSegment = "Never Purchased";
      if (fTotalOrders > 0) {
        if (rRecencyDays > 90) {
          calculatedSegment = "Inactive";
        } else if (rRecencyDays > 60) {
          calculatedSegment = "At Risk";
        } else {
          const daysSinceFirst = firstOrder
            ? Math.floor((currentTime - firstOrder.getTime()) / (1000 * 3600 * 24))
            : 0;
          calculatedSegment = daysSinceFirst <= 30 ? "New" : "Active/Repeat";
        }
      }

      return {
        id: user.externalCustomerId,
        name: user.name || user.businessName || "Unknown",
        email: user.email || "",
        phone: user.phone || null,
        joinedAt: user.createdAt,
        totalOrders: fTotalOrders,
        totalSpent: mTotalSpent,
        aov: fTotalOrders > 0 ? mTotalSpent / fTotalOrders : 0,
        lastOrderDate: lastOrder,
        firstOrderDate: firstOrder,
        recencyDays: rRecencyDays,
        segment: calculatedSegment,
      };
    });

    return NextResponse.json({
      customers,
      pagination: {
        total,
        page,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err: any) {
    console.error("[Intelligence Customers API Error]:", err);
    return NextResponse.json({ error: "Failed to fetch customers" }, { status: 500 });
  }
}
