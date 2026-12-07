import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import prisma from "@/lib/db";
import { FLAG_DEFINITIONS, getSessionDropoffAnalytics } from "@/customer-intelligence/lib/intelligence";
import { WHATSAPP_TEMPLATES } from "@/customer-intelligence/lib/intelligence-messages";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();

    const searchParams = req.nextUrl.searchParams;
    const filterFlag = searchParams.get("flag") || "";
    const filterStatus = searchParams.get("status") || "pending"; // 'pending' | 'resolved' | 'all'
    const searchQuery = searchParams.get("q") || "";

    const whereClause: any = {};

    if (filterFlag) {
      whereClause.flag = filterFlag;
    }

    if (filterStatus === "pending") {
      whereClause.resolved = false;
    } else if (filterStatus === "resolved") {
      whereClause.resolved = true;
    }

    if (searchQuery.trim()) {
      const matchedCustomers = await prisma.cICustomer.findMany({
        where: {
          deletedAt: null,
          OR: [
            { email: { contains: searchQuery.trim(), mode: "insensitive" } },
            { name: { contains: searchQuery.trim(), mode: "insensitive" } },
            { phone: { contains: searchQuery.trim() } },
          ],
        },
        select: { externalCustomerId: true },
        take: 100,
      });
      whereClause.customerId = { in: matchedCustomers.map((c) => c.externalCustomerId) };
    }

    const [flags, totalCount, pendingCount, resolvedCount, dropoffAnalytics] = await Promise.all([
      prisma.cICustomerFlag.findMany({
        where: whereClause,
        orderBy: { lastUpdatedAt: "desc" },
        take: 100,
      }),
      prisma.cICustomerFlag.count(),
      prisma.cICustomerFlag.count({ where: { resolved: false } }),
      prisma.cICustomerFlag.count({ where: { resolved: true } }),
      getSessionDropoffAnalytics(),
    ]);

    const customerIds = Array.from(new Set(flags.map((f) => f.customerId)));
    const [customersList, recentOrdersList] = customerIds.length
      ? await Promise.all([
          prisma.cICustomer.findMany({
            where: { externalCustomerId: { in: customerIds }, deletedAt: null },
          }),
          prisma.cIOrder.findMany({
            where: { externalCustomerId: { in: customerIds } },
            orderBy: { createdAt: "desc" },
            take: 200,
          }),
        ])
      : [[], []];

    const customerMap = new Map(customersList.map((c) => [c.externalCustomerId, c]));
    const ordersByCust = new Map<string, Array<{ id: string; total: number; status: string; createdAt: Date }>>();
    for (const o of recentOrdersList) {
      if (!o.externalCustomerId) continue;
      const list = ordersByCust.get(o.externalCustomerId) || [];
      if (list.length < 2) {
        list.push({
          id: o.externalOrderId,
          total: Math.round(Number(o.totalInr) * 100),
          status: o.status,
          createdAt: o.createdAt,
        });
        ordersByCust.set(o.externalCustomerId, list);
      }
    }

    // Format flags with definitions and human-readable metadata
    const formattedFlags = flags.map((item) => {
      const def = FLAG_DEFINITIONS[item.flag] || {
        key: item.flag,
        label: item.flag.replace(/_/g, " "),
        description: "Customer behavioral flag",
        suggestedAction: "Follow up with customer directly.",
        badgeColor: "bg-gray-100 text-gray-800 border-gray-300",
        category: "other",
      };

      const cust = customerMap.get(item.customerId);
      const customerName = cust?.name || cust?.email?.split("@")[0] || item.customerId;
      const customerPhone = cust?.phone || "N/A";
      const customerLocation = cust?.city && cust?.state ? `${cust.city}, ${cust.state}` : "Unknown";

      const evidence: string[] = Array.isArray(item.evidence)
        ? (item.evidence as any[]).map((e) => String(e))
        : [String(item.evidence)];

      // Generate personalized WhatsApp message for this specific customer + flag
      const templateDef = WHATSAPP_TEMPLATES[item.flag];
      const waTemplate = templateDef
        ? templateDef.message(customerName, evidence)
        : `Hi ${customerName}, this is the Ekora Wholesale team. We wanted to reach out regarding your recent activity on our platform. How can we help?`;

      return {
        id: `${item.customerId}_${item.flag}`,
        userId: item.customerId,
        flag: item.flag,
        flagMeta: def,
        evidence,
        resolved: item.resolved,
        firstDetectedAt: item.firstDetectedAt,
        lastUpdatedAt: item.lastUpdatedAt,
        waTemplate,
        customer: {
          name: customerName,
          email: cust?.email || "",
          phone: customerPhone,
          location: customerLocation,
          role: cust?.role || "CUSTOMER",
          recentOrders: ordersByCust.get(item.customerId) || [],
        },
      };
    });

    return NextResponse.json({
      flags: formattedFlags,
      stats: {
        total: totalCount,
        pending: pendingCount,
        resolved: resolvedCount,
        totalTrackedVisitors: dropoffAnalytics.totalSessions,
        totalVisitorDropoffs: dropoffAnalytics.totalDropoffs,
      },
      flagDefinitions: FLAG_DEFINITIONS,
      funnel: dropoffAnalytics,
    });
  } catch (error: any) {
    if (error.message === "UNAUTHORIZED" || error.message?.includes("Admin")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("GET Intelligence Error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to load intelligence data" },
      { status: 500 }
    );
  }
}
