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
}
