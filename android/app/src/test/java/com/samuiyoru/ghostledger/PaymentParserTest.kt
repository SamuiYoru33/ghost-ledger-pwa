package com.samuiyoru.ghostledger

import org.junit.Assert.*
import org.junit.Test

class PaymentParserTest {

    @Test
    fun parsesWeChatPayAndIgnoresChatMessages() {
        val pay = PaymentParser.parse(
            pkg = "com.tencent.mm",
            title = "微信支付",
            text = "微信支付：已支付39.00元，收款方：瑞幸咖啡",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(pay)
        assertEquals("wechat", pay!!.channel)
        assertEquals("out", pay.direction)
        assertEquals(3900L, pay.amountCents)
        assertEquals("瑞幸咖啡", pay.merchant)

        val chat = PaymentParser.parse(
            pkg = "com.tencent.mm",
            title = "张三",
            text = "我刚消费了50元请你喝奶茶",
            timestampMs = 1_766_100_000_000L
        )
        assertNull(chat)
    }

    @Test
    fun parsesAlipayAutoParkingPayment() {
        val park = PaymentParser.parse(
            pkg = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "免密支付：你有一笔15.00元的自动扣款，商户：万象城地下停车场",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(park)
        assertEquals("alipay", park!!.channel)
        assertEquals("out", park.direction)
        assertEquals(1500L, park.amountCents)
        assertEquals("万象城地下停车场", park.merchant)
    }

    @Test
    fun parsesCmbToIcbcRentTransferPairAndLandlordOutflow() {
        val cmbOut = PaymentParser.parse(
            pkg = "cmb.pb",
            title = "招商银行",
            text = "您尾号6618储蓄卡12月19日转出人民币4,200.00元，当前余额28,500.00元。",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(cmbOut)
        assertEquals("bank", cmbOut!!.channel)
        assertEquals("out", cmbOut.direction)
        assertEquals(420000L, cmbOut.amountCents)
        assertEquals("招行", cmbOut.bankBrand)
        assertEquals("6618", cmbOut.cardLast4)
        assertFalse(cmbOut.isCredit)

        val icbcIn = PaymentParser.parse(
            pkg = "com.icbc",
            title = "中国工商银行",
            text = "您尾号3321账户12月19日跨行转入4200.00元，可用余额5,100.00元。",
            timestampMs = 1_766_100_060_000L
        )
        assertNotNull(icbcIn)
        assertEquals("bank", icbcIn!!.channel)
        assertEquals("in", icbcIn.direction)
        assertEquals(420000L, icbcIn.amountCents)
        assertEquals("工行", icbcIn.bankBrand)
        assertEquals("3321", icbcIn.cardLast4)

        val icbcRentOut = PaymentParser.parse(
            pkg = "com.oplus.mms",
            title = "95588",
            text = "【工商银行】您尾号3321卡12月19日转账支出4200.00元，余额900.00元。",
            timestampMs = 1_766_100_180_000L
        )
        assertNotNull(icbcRentOut)
        assertEquals("sms", icbcRentOut!!.channel)
        assertEquals("out", icbcRentOut.direction)
        assertEquals(420000L, icbcRentOut.amountCents)
        assertEquals("工行", icbcRentOut.bankBrand)
        assertEquals("3321", icbcRentOut.cardLast4)
    }

    @Test
    fun parsesCreditCardSmsAndRejectsOtpAndPromos() {
        val cc = PaymentParser.parse(
            pkg = "com.oplus.mms",
            title = "95555",
            text = "【招商银行】您尾号8821信用卡12月19日消费人民币39.00元，商户：财付通-瑞幸咖啡，可用额度50000元。",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(cc)
        assertEquals("bank_credit", cc!!.channel)
        assertEquals("out", cc.direction)
        assertEquals(3900L, cc.amountCents)
        assertEquals("招行", cc.bankBrand)
        assertEquals("8821", cc.cardLast4)
        assertTrue(cc.isCredit)
        assertEquals("瑞幸咖啡", cc.merchant)

        val otp = PaymentParser.parse(
            pkg = "com.oplus.mms",
            title = "95555",
            text = "【招商银行】验证码882193，您正在进行消费500元支付确认，请勿泄露。",
            timestampMs = 1_766_100_000_000L
        )
        assertNull(otp)

        val promo = PaymentParser.parse(
            pkg = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "恭喜获得15元立减金优惠券，点击立即领取！",
            timestampMs = 1_766_100_000_000L
        )
        assertNull(promo)
    }

    @Test
    fun handlesRealWorldChinaNotificationsWithCouponsAndMemos() {
        // 1. WeChat payment mentioning 立减金 (must NOT be rejected by promo filter, must extract 28.00 not 2.00!)
        val wxWithCoupon = PaymentParser.parse(
            pkg = "com.tencent.mm",
            title = "微信支付",
            text = "已支付¥28.00，已使用立减金2.00元，收款方：霸王茶姬",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(wxWithCoupon)
        assertEquals(2800L, wxWithCoupon!!.amountCents)
        assertEquals("霸王茶姬", wxWithCoupon.merchant)

        // 2. CMB credit notification using 网上支付 + 人民币39.00 (no trailing 元)
        val cmbOnline = PaymentParser.parse(
            pkg = "cmb.pb",
            title = "招商银行",
            text = "您尾号8821信用卡12月20日14:22网上支付人民币39.00，商户：财付通-瑞幸咖啡",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(cmbOnline)
        assertEquals(3900L, cmbOnline!!.amountCents)
        assertEquals("招行", cmbOnline.bankBrand)
        assertEquals("8821", cmbOnline.cardLast4)
        assertTrue(cmbOnline.isCredit)

        // 3. ICBC notification with parenthesized memo between verb and amount
        val icbcMemo = PaymentParser.parse(
            pkg = "com.oplus.messaging",
            title = "95588",
            text = "【工商银行】您尾号3321卡12月20日18:10手机银行支出(跨行汇款)4,200.00元，余额12,345.67元",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(icbcMemo)
        assertEquals(420000L, icbcMemo!!.amountCents)
        assertEquals("工行", icbcMemo.bankBrand)
        assertEquals("3321", icbcMemo.cardLast4)

        // 4. WeChat hidden notification detail produces helpful plain-Chinese diagnosis
        val hiddenDiag = PaymentParser.parseWithDiagnosis(
            pkg = "com.tencent.mm",
            title = "微信",
            text = "微信支付: 你收到了一条消息",
            timestampMs = 1_766_100_000_000L
        )
        assertNull(hiddenDiag.event)
        assertTrue(hiddenDiag.reason.contains("通知显示消息详情"))

        // 5. WeChat receipt-only card without amount produces helpful diagnosis
        val voucherDiag = PaymentParser.parseWithDiagnosis(
            pkg = "com.tencent.mm",
            title = "微信支付",
            text = "微信支付凭证",
            timestampMs = 1_766_100_000_000L
        )
        assertNull(voucherDiag.event)
        assertTrue(voucherDiag.reason.contains("不含金额"))

        // 6. Exact real-world CMB App notification reported by user (blind notice -> needsClaim = true!)
        val cmbReal = PaymentParser.parse(
            pkg = "cmb.pb",
            title = "招商银行",
            text = "信用卡通知：您尾号8821的信用卡消费39元",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(cmbReal)
        assertEquals("bank_credit", cmbReal!!.channel)
        assertEquals("out", cmbReal.direction)
        assertEquals(3900L, cmbReal.amountCents)
        assertEquals("招行", cmbReal.bankBrand)
        assertEquals("8821", cmbReal.cardLast4)
        assertTrue(cmbReal.isCredit)
        assertTrue(cmbReal.needsClaim)

        // 7. WeChat bank official account alert (no "微信支付" string, must still capture cleanly!)
        val wxBankOfficial = PaymentParser.parse(
            pkg = "com.tencent.mm",
            title = "招商银行信用卡",
            text = "信用卡通知：您尾号8821的信用卡消费28.50元",
            timestampMs = 1_766_100_000_000L
        )
        assertNotNull(wxBankOfficial)
        assertEquals("bank_credit", wxBankOfficial!!.channel)
        assertEquals(2850L, wxBankOfficial.amountCents)
        assertEquals("8821", wxBankOfficial.cardLast4)
        assertTrue(wxBankOfficial.needsClaim)
    }

    @Test
    fun parsesSelfTestWithoutFourDigitCodeAndDetectsRedaction() {
        val selfTest = PaymentParser.parse(
            pkg = "cmb.pb",
            title = "招商银行",
            text = "信用卡通知：招商银行信用卡消费1.00元 [测试]",
            timestampMs = 1_766_100_000_000L,
            isSelfTest = true
        )
        assertNotNull(selfTest)
        assertEquals("bank_credit", selfTest!!.channel)
        assertEquals("out", selfTest.direction)
        assertEquals(100L, selfTest.amountCents)
        assertEquals("招行", selfTest.bankBrand)
        assertTrue(selfTest.isCredit)
        assertTrue(selfTest.isSelfTest)

        assertTrue(PaymentNotificationListener.isRedactedText("招商银行", "Sensitive notification content hidden"))
        assertTrue(PaymentNotificationListener.isRedactedText("招商银行", "敏感通知内容已隐藏"))
        assertFalse(PaymentNotificationListener.isRedactedText("招商银行", "信用卡消费39元"))
    }
}

