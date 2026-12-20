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
    val needsClaim: Boolean,
    val isSelfTest: Boolean,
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
        put("needsClaim", needsClaim)
        put("isSelfTest", isSelfTest)
        put("timestampMs", timestampMs)
        put("rawTitle", rawTitle)
        put("rawText", rawText)
    }
}

data class ParseDiagnosis(
    val event: CapturedPaymentEvent?,
    val status: String, // captured | ignored
    val reason: String
)

object PaymentParser {

    private val WECHAT_PACKAGES = setOf("com.tencent.mm")
    private val ALIPAY_PACKAGES = setOf("com.eg.android.AlipayGphone")
    private val SMS_PACKAGES = setOf(
        "com.android.mms",
        "com.oplus.mms",
        "com.oplus.messaging",
        "com.coloros.mms",
        "com.heytap.mms",
        "com.google.android.apps.messaging",
        "com.android.messaging",
        "com.samsung.android.messaging",
        "com.miui.mms"
    )
    private val BANK_PACKAGE_BRAND = mapOf(
        "cmb.pb" to "招行",
        "com.cmbchina.ccd.pluto.cmbActivity" to "招行",
        "com.icbc" to "工行",
        "com.icbc.elife" to "工行",
        "com.icbc.im" to "工行",
        "com.chinamworld.main" to "建行",
        "com.chinamworld.bocmbci" to "中行",
        "com.android.bankabc" to "农行",
        "com.bankcomm.Bankcomm" to "交行",
        "com.ecitic.bank.mobile" to "中信",
        "com.pingan.paces.ccms" to "平安",
        "com.pingan.pocketbank" to "平安",
        "com.cgbchina.xpt" to "广发",
        "com.cib.cibmb" to "兴业",
        "cn.com.cmbc.newmbank" to "民生",
        "com.yitong.mbank.psbc" to "邮储",
        "com.spdbccc.app" to "浦发",
        "cn.com.spdb.mobilebank.per" to "浦发",
        "com.cebbank.mobile.cemb" to "光大",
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

    private val WECHAT_BANK_TITLE_REGEX = Regex(
        "银行|信用卡|掌上生活|招行|工行|建行|中行|农行|交行|中信|平安|广发|兴业|民生|邮储|浦发|光大|云闪付|服务通知"
    )
    private val STRUCTURED_BANK_ALERT_REGEX = Regex(
        "信用卡通知|交易提醒|动账提醒|消费提醒|账户变动|您尾号\\s*\\d{3,4}"
    )

    // Always non-expense system/marketing alerts
    private val HARD_NOISE_REGEX = Regex(
        "验证码|动态码|校验码|登录确认|登录提醒|安全验证|抽奖|直播|签到|昨日收益|收益到账|理财收益|余额宝收益|账单已出|本期账单|还款提醒|最后还款日|额度调整|提额|贷款|借呗额度|推广|广告|营销活动"
    )

    // Promo keywords that ALSO frequently appear as add-ons inside real WeChat/Alipay/Bank payment receipts!
    private val SOFT_PROMO_REGEX = Regex("优惠券|立减金|红包待领|领红包|积分兑换")
    private val STRONG_PAY_CONFIRM_REGEX = Regex(
        "已支付|支付成功|付款成功|消费|扣款|扣费|自动扣款|免密支付|免密扣款|转出|汇出|支出|转账支出|转账汇款|支取|刷卡|实付|网银支付|网上支付|快捷支付"
    )

    private val OUT_REGEX = Regex(
        "支出|消费|已支付|支付成功|支付凭证|网上支付|网银支付|快捷支付|免密支付|免密扣款|自动扣款|付款|扣款|扣费|扣划|代扣|转出|汇出|转账支出|转账汇款|转账支取|支取|出账|刷卡|实付|缴费|停车费|通行费|高速费|乘车|花呗|买单|支付人民币|支付[¥￥\\d]"
    )

    private val IN_REGEX = Regex(
        "转入|收入|收款|入账|到账|收到|存入|汇入|转账存入|工资|退款到账|退回|冲正"
    )

    private val BANK_BRAND_PATTERNS = listOf(
        "招行" to Regex("招商银行|招行|掌上生活|一卡通|95555"),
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

    private val LAST4_REGEX = Regex("(?:尾号|末四位|卡号|账户|\\*{2,4}|\\()\\s*(\\d{3,4})(?:\\)|号|卡|的)?")

    // Strip balances, limits, and secondary coupon/discount amounts BEFORE reading the main payment amount
    private val SECONDARY_AMOUNT_STRIP_REGEX = Regex(
        "(?:余额|可用余额|当前余额|活期余额|可用额度|剩余额度|信用额度|账单金额|最低还款|已使用立减金|立减金|已优惠|优惠减|抵扣|减免|获赠|返现)[：:为人民币RMB¥￥\\s]*-?[\\d,]+(?:\\.\\d{1,2})?\\s*元?"
    )

    private val AMOUNT_WITH_CONTEXT_REGEX = Regex(
        "(?:支出|消费|已支付|支付成功|支付|付款成功|付款|实付|扣款|扣费|扣划|自动扣款|免密支付|免密扣款|转出|汇出|转账汇款|转账支出|支取|转入|入账|到账|存入|汇入|人民币|RMB|CNY|金额|¥|￥)\\s*(?:[（(][^）)]{1,18}[）)])?\\s*[：:为人民币RMB]*\\s*[¥￥]?\\s*([\\d,]+(?:\\.\\d{1,2})?)\\s*元?"
    )
    private val AMOUNT_WITH_UNIT_REGEX = Regex("(?:[¥￥]\\s*([\\d,]+(?:\\.\\d{1,2})?)|([\\d,]+(?:\\.\\d{1,2})?)\\s*元)")

    fun isSmsPackage(pkg: String): Boolean {
        val lower = pkg.lowercase()
        return pkg in SMS_PACKAGES ||
            lower.endsWith(".mms") ||
            lower.contains(".mms.") ||
            lower.contains("messaging") ||
            lower.contains("sms")
    }

    fun isSupportedPackage(pkg: String): Boolean {
        if (pkg in WECHAT_PACKAGES || pkg in ALIPAY_PACKAGES || isSmsPackage(pkg) || pkg in BANK_PACKAGE_BRAND) {
            return true
        }
        val lower = pkg.lowercase()
        return lower.contains("bank") ||
            lower.contains("cmb") ||
            lower.contains("icbc") ||
            lower.contains("unionpay") ||
            lower.contains("alipay") ||
            lower.contains("wallet")
    }

    fun isLikelyFinancialText(title: String, text: String): Boolean {
        val full = "$title $text"
        return full.contains("支付") || full.contains("消费") || full.contains("扣款") ||
            full.contains("转出") || full.contains("转入") || full.contains("银行") ||
            full.contains("信用卡") || full.contains("尾号") || full.contains("¥") ||
            full.contains("￥") || full.contains("元") || STRUCTURED_BANK_ALERT_REGEX.containsMatchIn(full)
    }

    fun parse(pkg: String, title: String, text: String, timestampMs: Long, isSelfTest: Boolean = false): CapturedPaymentEvent? {
        return parseWithDiagnosis(pkg, title, text, timestampMs, isSelfTest).event
    }

    fun parseWithDiagnosis(
        pkg: String,
        title: String,
        text: String,
        timestampMs: Long,
        isSelfTest: Boolean = false
    ): ParseDiagnosis {
        val supported = isSupportedPackage(pkg)
        val t = title.trim()
        val b = text.trim()
        val full = "$t $b".trim()
        if (full.length < 3) {
            return ParseDiagnosis(null, "ignored", "通知内容为空")
        }

        val isSms = isSmsPackage(pkg)
        val detectedBrand = detectBankBrand(pkg, full)

        // Allow unknown packages if they clearly announce a structured bank/credit transaction (e.g. OEM push relay)
        if (!supported) {
            val clearBankAlert = (detectedBrand.isNotEmpty() || STRUCTURED_BANK_ALERT_REGEX.containsMatchIn(full)) &&
                STRONG_PAY_CONFIRM_REGEX.containsMatchIn(full)
            if (!clearBankAlert) {
                return ParseDiagnosis(null, "ignored", "非支付/银行类应用")
            }
        }

        if (HARD_NOISE_REGEX.containsMatchIn(full)) {
            return ParseDiagnosis(null, "ignored", "验证码/营销/收益提醒（已过滤）")
        }

        if (SOFT_PROMO_REGEX.containsMatchIn(full) && !STRONG_PAY_CONFIRM_REGEX.containsMatchIn(full)) {
            return ParseDiagnosis(null, "ignored", "纯优惠券/红包活动提醒（已过滤）")
        }

        // For WeChat: allow WeChat Pay AND bank official account alerts (e.g. 招商银行信用卡), while strictly skipping friend chats!
        var isWeChatBankOfficial = false
        if (pkg in WECHAT_PACKAGES) {
            if (b.contains("你收到了一条消息") || b.contains("条新消息") || b.contains("发来一条消息")) {
                return ParseDiagnosis(null, "ignored", "微信未显示通知详情（去微信：我→设置→消息通知→打开「通知显示消息详情」）")
            }
            val isPayNotice = t.contains("微信支付") || t.contains("微信收款") || t.contains("微信零钱") ||
                b.contains("微信支付") || b.contains("已支付") || b.contains("支付成功") ||
                b.contains("支付凭证") || b.contains("扣款") || b.contains("扣费") ||
                b.contains("免密支付") || b.contains("自动扣款") || b.contains("付款")
            isWeChatBankOfficial = WECHAT_BANK_TITLE_REGEX.containsMatchIn(t) || STRUCTURED_BANK_ALERT_REGEX.containsMatchIn(b)
            if (!isPayNotice && !isWeChatBankOfficial) {
                return ParseDiagnosis(null, "ignored", "微信普通聊天通知（已跳过）")
            }
            if (extractAmountCents(full) == null && (b.contains("支付凭证") || b.contains("扣费凭证") || t.contains("微信支付"))) {
                return ParseDiagnosis(null, "ignored", "微信仅推送了「支付凭证」不含金额（建议打开招行/银行App动账通知）")
            }
        }

        if (isSms) {
            val hasBankOrPay = detectedBrand.isNotEmpty() || full.contains("银行") ||
                full.contains("支付宝") || full.contains("微信支付") || full.contains("云闪付") ||
                full.contains("信用卡") || full.contains("储蓄卡") || full.contains("借记卡")
            if (!hasBankOrPay) {
                return ParseDiagnosis(null, "ignored", "普通短信（非银行/支付动账）")
            }
        }

        val hasOut = OUT_REGEX.containsMatchIn(full)
        val hasIn = IN_REGEX.containsMatchIn(full)
        if (!hasOut && !hasIn) {
            return ParseDiagnosis(null, "ignored", "未检测到明确的支出/转入关键词")
        }

        val direction = when {
            hasIn && !hasOut -> "in"
            hasOut && !hasIn -> "out"
            full.contains("转入") || full.contains("收到") || full.contains("入账") || full.contains("存入") || full.contains("到账") -> {
                if (full.contains("已转出") || full.contains("转账支出") || full.contains("跨行转出") || full.contains("转账汇款")) "out" else "in"
            }
            else -> "out"
        }

        val amountCents = extractAmountCents(full)
        if (amountCents == null || amountCents <= 0L) {
            return ParseDiagnosis(null, "ignored", "通知正文未包含可识别的金额数字")
        }

        val bankBrand = detectedBrand
        val cardLast4 = extractCardLast4(full)
        val isCredit = pkg in CREDIT_ONLY_PACKAGES ||
            full.contains("信用卡") || full.contains("贷记卡") || full.contains("花呗") || full.contains("掌上生活")

        val channel = when {
            pkg in WECHAT_PACKAGES -> if (isWeChatBankOfficial && (isCredit || bankBrand.isNotEmpty())) (if (isCredit) "bank_credit" else "bank") else "wechat"
            pkg in ALIPAY_PACKAGES -> "alipay"
            isSms -> if (isCredit) "bank_credit" else "sms"
            isCredit -> "bank_credit"
            else -> "bank"
        }

        val merchantRes = extractMerchantWithGenericFlag(channel, bankBrand, direction, t, b, full, isSelfTest)
        val merchant = merchantRes.first
        val needsClaim = direction == "out" && merchantRes.second && !full.contains("信用卡还款") && !full.contains("还信用卡")
        val minuteBucket = if (isSelfTest) timestampMs / 1000L else timestampMs / 60_000L
        val captureKey = sha256Short("$channel|$direction|$amountCents|$bankBrand|$cardLast4|$merchant|$minuteBucket|${if (isSelfTest) "t" else "r"}")

        val event = CapturedPaymentEvent(
            captureKey = captureKey,
            channel = channel,
            direction = direction,
            amountCents = amountCents,
            merchant = merchant,
            bankBrand = bankBrand,
            cardLast4 = cardLast4,
            isCredit = isCredit,
            needsClaim = needsClaim,
            isSelfTest = isSelfTest,
            timestampMs = timestampMs,
            rawTitle = t.take(60),
            rawText = b.take(180)
        )
        val claimHint = if (needsClaim) "（待认领分类）" else ""
        return ParseDiagnosis(event, "captured", "已识别 ${if (direction == "in") "转入" else "支出"} ¥${"%.2f".format(amountCents / 100.0)}$claimHint")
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
        val cleaned = SECONDARY_AMOUNT_STRIP_REGEX.replace(full, " ")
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

    /** Returns Pair(merchantName, isGenericBlindNotice) */
    private fun extractMerchantWithGenericFlag(
        channel: String,
        bankBrand: String,
        direction: String,
        title: String,
        body: String,
        full: String,
        isSelfTest: Boolean
    ): Pair<String, Boolean> {
        if (isSelfTest) {
            return Pair("${if (bankBrand.isNotEmpty()) bankBrand else "本机"}消费 [测试]", true)
        }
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
                if (cand.length >= 2 && !cand.all { it.isDigit() } && cand !in setOf("您尾号", "信用卡", "储蓄卡")) {
                    return Pair(cand.take(24), false)
                }
            }
        }
        if (full.contains("停车") || full.contains("泊车") || full.contains("车场")) {
            return Pair(if (channel == "alipay") "支付宝自动停车缴费" else "停车缴费", false)
        }
        if (direction == "in") {
            return Pair(if (bankBrand.isNotEmpty()) "${bankBrand}转入" else "银行转入", false)
        }
        if (full.contains("转出") || full.contains("转账") || full.contains("汇出")) {
            return Pair(if (bankBrand.isNotEmpty()) "${bankBrand}转账支出" else "银行转账支出", true)
        }
        val fallback = when (channel) {
            "wechat" -> "微信支付"
            "alipay" -> "支付宝消费"
            else -> if (bankBrand.isNotEmpty()) "${bankBrand}消费" else "银行卡消费"
        }
        return Pair(fallback, true)
    }

    private fun sha256Short(input: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return bytes.take(10).joinToString("") { "%02x".format(it) }
    }
}
