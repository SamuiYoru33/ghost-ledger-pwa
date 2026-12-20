package com.samuiyoru.ghostledger

import org.json.JSONObject
import java.security.MessageDigest

data class CapturedPaymentEvent(
    val captureKey: String,
    val channel: String,      // wechat | alipay | bank | bank_credit | sms
    val direction: String,    // out | in
    val amountCents: Long,
    val merchant: String,
    val bankBrand: String,
    val cardLast4: String,
    val isCredit: Boolean,
    val timestampMs: Long,
    val rawTitle: String,
    val rawText: String
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("captureKey", captureKey)
        put("channel", channel)
        put("direction", direction)
        put("amountCents", amountCents)
        put("merchant", merchant)
        put("bankBrand", bankBrand)
        put("cardLast4", cardLast4)
        put("isCredit", isCredit)
        put("timestampMs", timestampMs)
        put("rawTitle", rawTitle)
        put("rawText", rawText)
    }
}

object PaymentParser {

    private val WECHAT_PACKAGES = setOf("com.tencent.mm")
    private val ALIPAY_PACKAGES = setOf("com.eg.android.AlipayGphone")
    private val SMS_PACKAGES = setOf(
        "com.android.mms",
        "com.oplus.mms",
        "com.coloros.mms",
        "com.heytap.mms",
        "com.google.android.apps.messaging",
        "com.samsung.android.messaging",
        "com.miui.mms"
    )
    private val BANK_PACKAGE_BRAND = mapOf(
        "cmb.pb" to "招行",
        "com.cmbchina.ccd.pluto.cmbActivity" to "招行",
        "com.icbc" to "工行",
        "com.icbc.elife" to "工行",
        "com.chinamworld.main" to "建行",
        "com.chinamworld.bocmbci" to "中行",
        "com.android.bankabc" to "农行",
        "com.bankcomm.Bankcomm" to "交行",
        "com.ecitic.bank.mobile" to "中信",
        "com.pingan.paces.ccms" to "平安",
        "com.cgbchina.xpt" to "广发",
        "com.cib.cibmb" to "兴业",
        "cn.com.cmbc.newmbank" to "民生",
        "com.yitong.mbank.psbc" to "邮储",
        "com.spdbccc.app" to "浦发",
        "com.unionpay" to "",
        "com.jd.jrapp" to "",
        "com.sankuai.meituan" to ""
    )

    private val CREDIT_ONLY_PACKAGES = setOf(
        "com.cmbchina.ccd.pluto.cmbActivity",
        "com.icbc.elife",
        "com.pingan.paces.ccms",
        "com.spdbccc.app"
    )

    private val NOISE_REGEX = Regex(
        "验证码|动态码|校验码|登录确认|优惠券|立减金|红包待领|领红包|抽奖|直播|签到|积分兑换|昨日收益|收益到账|理财收益|余额宝收益|账单已出|还款提醒|额度调整|推广|广告"
    )

    private val OUT_REGEX = Regex(
        "支出|消费|已支付|付款|扣款|扣费|自动扣款|免密支付|免密扣款|转出|汇出|转账支取|支取|快捷支付|代扣|停车费|缴费|支付成功|刷卡|网银支付|花呗"
    )

    private val IN_REGEX = Regex(
        "转入|收入|收款|入账|到账|收到|存入|汇入|转账存入|工资|退款到账"
    )

    private val BANK_BRAND_PATTERNS = listOf(
        "招行" to Regex("招商银行|招行|掌上生活|95555"),
        "工行" to Regex("工商银行|工行|工银|95588"),
        "建行" to Regex("建设银行|建行|95533"),
        "中行" to Regex("中国银行|中行|95566"),
        "农行" to Regex("农业银行|农行|95599"),
        "交行" to Regex("交通银行|交行|95559"),
        "中信" to Regex("中信银行|中信|95558"),
        "平安" to Regex("平安银行|平安信用卡|95511"),
        "广发" to Regex("广发银行|广发|95508"),
        "兴业" to Regex("兴业银行|兴业|95561"),
        "民生" to Regex("民生银行|民生|95568"),
        "邮储" to Regex("邮储银行|邮政储蓄|95580"),
        "浦发" to Regex("浦发银行|浦发|95528"),
        "光大" to Regex("光大银行|光大|95595")
    )

    private val LAST4_REGEX = Regex("(?:尾号|末四位|卡号|账户|\\*{2,4}|\\()\\s*(\\d{4})(?:\\)|号|卡)?")
    private val BALANCE_STRIP_REGEX = Regex("(?:余额|可用余额|当前余额|可用额度|剩余额度|账单金额|最低还款)[：:为人民币¥￥\\s]*-?[\\d,]+(?:\\.\\d{1,2})?\\s*元?")
    private val AMOUNT_WITH_CONTEXT_REGEX = Regex(
        "(?:支出|消费|已支付|支付|付款|扣款|扣费|自动扣款|免密支付|转出|汇出|支取|转入|入账|到账|存入|汇入|人民币|RMB|CNY|金额|¥|￥)\\s*[：:为]?\\s*[¥￥]?\\s*([\\d,]+(?:\\.\\d{1,2})?)\\s*元?"
    )
    private val AMOUNT_WITH_UNIT_REGEX = Regex("(?:[¥￥]\\s*([\\d,]+(?:\\.\\d{1,2})?)|([\\d,]+(?:\\.\\d{1,2})?)\\s*元)")

    fun isSupportedPackage(pkg: String): Boolean {
        return pkg in WECHAT_PACKAGES || pkg in ALIPAY_PACKAGES || pkg in SMS_PACKAGES || pkg in BANK_PACKAGE_BRAND
    }

    fun parse(pkg: String, title: String, text: String, timestampMs: Long): CapturedPaymentEvent? {
        if (!isSupportedPackage(pkg)) return null
        val t = title.trim()
        val b = text.trim()
        val full = "$t $b".trim()
        if (full.length < 4) return null

        // Strictly reject verification codes, promos, ads, yield reports
        if (NOISE_REGEX.containsMatchIn(full)) return null

        // For WeChat: strictly ignore normal friend/group chat notifications!
        if (pkg in WECHAT_PACKAGES) {
            val isPayNotice = t.contains("微信支付") || t.contains("微信收款") ||
                b.contains("微信支付") || b.contains("已支付") || b.contains("支付凭证") ||
                b.contains("扣款成功") || b.contains("免密支付") || b.contains("自动扣款")
            if (!isPayNotice) return null
        }

        // For SMS: must look like a real bank/payment transaction notice
        if (pkg in SMS_PACKAGES) {
            val hasBankOrPay = detectBankBrand(pkg, full).isNotEmpty() || full.contains("银行") || full.contains("支付宝") || full.contains("微信支付") || full.contains("云闪付")
            if (!hasBankOrPay) return null
        }

        val hasOut = OUT_REGEX.containsMatchIn(full)
        val hasIn = IN_REGEX.containsMatchIn(full)
        if (!hasOut && !hasIn) return null

        // Determine direction carefully (e.g. "招行向工行转出" -> out; "工行收到招行转入" -> in)
        val direction = when {
            hasIn && !hasOut -> "in"
            hasOut && !hasIn -> "out"
            // Both words present (e.g. "收到招行转出至您工行账户的转入" or "向尾号3321转出")
            full.contains("转入") || full.contains("收到") || full.contains("入账") || full.contains("存入") || full.contains("到账") -> {
                if (full.contains("已转出") || full.contains("转账支出") || full.contains("跨行转出")) "out" else "in"
            }
            else -> "out"
        }

        val amountCents = extractAmountCents(full) ?: return null
        if (amountCents <= 0L) return null

        val bankBrand = detectBankBrand(pkg, full)
        val cardLast4 = extractCardLast4(full)
        val isCredit = pkg in CREDIT_ONLY_PACKAGES ||
            full.contains("信用卡") || full.contains("贷记卡") || full.contains("花呗") || full.contains("掌上生活")

        val channel = when {
            pkg in WECHAT_PACKAGES -> "wechat"
            pkg in ALIPAY_PACKAGES -> "alipay"
            pkg in SMS_PACKAGES -> if (isCredit) "bank_credit" else "sms"
            isCredit -> "bank_credit"
            else -> "bank"
        }

        val merchant = extractMerchant(channel, bankBrand, direction, t, b, full)
        val minuteBucket = timestampMs / 60_000L
        val captureKey = sha256Short("$channel|$direction|$amountCents|$bankBrand|$cardLast4|$merchant|$minuteBucket")

        return CapturedPaymentEvent(
            captureKey = captureKey,
            channel = channel,
            direction = direction,
            amountCents = amountCents,
            merchant = merchant,
            bankBrand = bankBrand,
            cardLast4 = cardLast4,
            isCredit = isCredit,
            timestampMs = timestampMs,
            rawTitle = t.take(60),
            rawText = b.take(180)
        )
    }

    private fun detectBankBrand(pkg: String, full: String): String {
        val fromPkg = BANK_PACKAGE_BRAND[pkg].orEmpty()
        if (fromPkg.isNotEmpty()) return fromPkg
        for ((brand, regex) in BANK_BRAND_PATTERNS) {
            if (regex.containsMatchIn(full)) return brand
        }
        return ""
    }

    private fun extractCardLast4(full: String): String {
        val m = LAST4_REGEX.find(full) ?: return ""
        return m.groupValues.getOrNull(1).orEmpty()
    }

    internal fun extractAmountCents(full: String): Long? {
        // Strip balance/credit-limit segments first so we NEVER mistake account balance for transaction amount!
        val cleaned = BALANCE_STRIP_REGEX.replace(full, " ")
        val ctxMatch = AMOUNT_WITH_CONTEXT_REGEX.find(cleaned)
        if (ctxMatch != null) {
            val raw = ctxMatch.groupValues[1]
            parseDecimalToCents(raw)?.let { if (it > 0L) return it }
        }
        val unitMatch = AMOUNT_WITH_UNIT_REGEX.find(cleaned)
        if (unitMatch != null) {
            val raw = unitMatch.groupValues[1].ifEmpty { unitMatch.groupValues[2] }
            parseDecimalToCents(raw)?.let { if (it > 0L) return it }
        }
        return null
    }

    private fun parseDecimalToCents(raw: String): Long? {
        val s = raw.replace(",", "").trim()
        val m = Regex("^(\\d+)(?:\\.(\\d{1,2}))?$").matchEntire(s) ?: return null
        val yuan = m.groupValues[1].toLongOrNull() ?: return null
        val dec = (m.groupValues[2] + "00").substring(0, 2).toLongOrNull() ?: return null
        if (yuan > 999_999_999L) return null
        return yuan * 100L + dec
    }

    private fun extractMerchant(
        channel: String,
        bankBrand: String,
        direction: String,
        title: String,
        body: String,
        full: String
    ): String {
        val patterns = listOf(
            Regex("(?:商户|收款方|收款人|对方户名|对方|交易场所|消费地点)[：:\\s]+([^，,。；;\\n（）()]{2,26})"),
            Regex("(?:向|在|于)\\s*([^，,。；;\\n]{2,22}?)(?:付款|支付|消费|扣款|缴费)"),
            Regex("([\\u4e00-\\u9fa5A-Za-z0-9]{2,18}(?:停车场|车场|泊车|咖啡|便利店|超市|餐厅|火锅|地铁|高速))")
        )
        for (p in patterns) {
            val m = p.find(body) ?: p.find(full)
            if (m != null) {
                val cand = m.groupValues[1].trim()
                    .replace(Regex("^(?:财付通|微信支付|支付宝|快捷支付)[-—:：\\s]*"), "")
                    .trim()
                if (cand.length >= 2 && !cand.all { it.isDigit() }) {
                    return cand.take(24)
                }
            }
        }
        if (full.contains("停车") || full.contains("泊车") || full.contains("车场")) {
            return if (channel == "alipay") "支付宝自动停车缴费" else "停车缴费"
        }
        if (direction == "in") {
            return if (bankBrand.isNotEmpty()) "${bankBrand}转入" else "银行转入"
        }
        if (full.contains("转出") || full.contains("转账") || full.contains("汇出")) {
            return if (bankBrand.isNotEmpty()) "${bankBrand}转账支出" else "银行转账支出"
        }
        return when (channel) {
            "wechat" -> "微信支付"
            "alipay" -> "支付宝消费"
            else -> if (bankBrand.isNotEmpty()) "${bankBrand}消费" else title.ifEmpty { "银行动账消费" }.take(20)
        }
    }

    private fun sha256Short(input: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return bytes.take(10).joinToString("") { "%02x".format(it) }
    }
}
