package com.yunqi.video.app.native.ui.login

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yunqi.video.app.native.ui.AppViewModel
import com.yunqi.video.app.native.ui.components.PrimaryButton

/**
 * 登录 / 注册页：
 *  - 顶部品牌区
 *  - 登录 / 注册切换 + 邮箱 / 密码 + 显隐密码
 *  - 提交按钮置底，loading 时禁用
 *  - 错误信息行内显示
 */
@Composable
fun LoginScreen(viewModel: AppViewModel, onBack: () -> Unit, onSuccess: () -> Unit) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var verificationCode by remember { mutableStateOf("") }
    var pwdVisible by remember { mutableStateOf(false) }
    var mode by remember { mutableStateOf("login") } // login / register

    val scroll = rememberScrollState()
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(scroll)
    ) {
        TopBar(onBack)
        Hero()
        Spacer(Modifier.height(8.dp))

        // 主表单
        Column(
            Modifier
                .padding(horizontal = 24.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // 模式切换 segmented control
            if (mode != "verify") {
                ModeSegment(selected = mode, onSelect = { mode = it })
                Spacer(Modifier.height(2.dp))
            }

            // 提示文案
            Text(
                when (mode) {
                    "register" -> "注册新账号，自动同步播放历史和收藏。"
                    "verify" -> "验证码已发送到该邮箱，完成验证后即可登录。"
                    else -> "欢迎回来，输入账号密码登录。"
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            // 邮箱
            OutlinedTextField(
                value = email,
                onValueChange = { email = it.trim().take(254) },
                label = { Text("邮箱") },
                placeholder = { Text("name@example.com") },
                singleLine = true,
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Email,
                    imeAction = ImeAction.Next
                ),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = MaterialTheme.colorScheme.primary,
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.45f)
                )
            )

            // 密码 + 显隐
            if (mode != "verify") OutlinedTextField(
                value = password,
                onValueChange = { password = it.take(64) },
                label = { Text(if (mode == "register") "设置密码（至少 8 位，含字母和数字）" else "密码") },
                singleLine = true,
                visualTransformation = if (pwdVisible) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                trailingIcon = {
                    IconButton(onClick = { pwdVisible = !pwdVisible }) {
                        Icon(
                            if (pwdVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = if (pwdVisible) "隐藏密码" else "显示密码",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                },
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier.fillMaxWidth(),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = MaterialTheme.colorScheme.primary,
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.45f)
                )
            )

            if (mode == "verify") {
                OutlinedTextField(
                    value = verificationCode,
                    onValueChange = { verificationCode = it.filter(Char::isDigit).take(6) },
                    label = { Text("6 位验证码") },
                    placeholder = { Text("输入邮箱验证码") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = MaterialTheme.colorScheme.primary,
                        unfocusedBorderColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.45f)
                    )
                )
            }

            // 错误
            if (state.lastError != null) {
                Text(
                    state.lastError ?: "",
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall
                )
            }

            Spacer(Modifier.height(2.dp))

            PrimaryButton(
                text = when {
                    state.loading -> when (mode) {
                        "register" -> "正在注册…"
                        "verify" -> "正在验证…"
                        else -> "正在登录…"
                    }
                    mode == "register" -> "注册并登录"
                    mode == "verify" -> "验证并登录"
                    else -> "登录"
                },
                onClick = {
                    val address = email.trim()
                    if (!android.util.Patterns.EMAIL_ADDRESS.matcher(address).matches()) return@PrimaryButton
                    val validNewPassword = password.length >= 8 && password.any(Char::isLetter) && password.any(Char::isDigit)
                    if (mode == "register" && !validNewPassword) return@PrimaryButton
                    when (mode) {
                        "register" -> viewModel.register(address, password) { pending ->
                            if (pending != null) mode = "verify"
                        }
                        "verify" -> viewModel.verifyEmail(address, verificationCode) { ok -> if (ok) onSuccess() }
                        else -> viewModel.login(address, password) { ok -> if (ok) onSuccess() }
                    }
                },
                enabled = !state.loading
                    && android.util.Patterns.EMAIL_ADDRESS.matcher(email.trim()).matches()
                    && when (mode) {
                        "register" -> password.length >= 8 && password.any(Char::isLetter) && password.any(Char::isDigit)
                        "verify" -> verificationCode.length == 6
                        else -> password.isNotBlank()
                    },
                modifier = Modifier.fillMaxWidth()
            )

            // 切换链接
            Spacer(Modifier.height(2.dp))
            if (mode == "verify") {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                    Text(
                        "重新发送验证码",
                        style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.clickable(enabled = !state.loading) {
                            viewModel.resendEmailVerification(email.trim())
                        }
                    )
                    Spacer(Modifier.size(16.dp))
                    Text(
                        "修改邮箱",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.clickable { mode = "register"; verificationCode = "" }
                    )
                }
            } else Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.Center
            ) {
                Text(
                    if (mode == "register") "已有账号？" else "还没有账号？",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.size(4.dp))
                Text(
                    if (mode == "register") "登录" else "注册",
                    style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.clickable {
                        mode = if (mode == "register") "login" else "register"
                    }
                )
            }
        }

        Spacer(Modifier.height(16.dp))
        Text(
            "登录即表示同意《用户协议》与《隐私政策》",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp),
            textAlign = androidx.compose.ui.text.style.TextAlign.Center
        )
        Spacer(Modifier.height(40.dp))
    }
}

@Composable
private fun Hero() {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 24.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Box(
            Modifier
                .size(46.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant),
            contentAlignment = Alignment.Center
        ) {
            Text("云", fontSize = 21.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
        }
        Spacer(Modifier.height(2.dp))
        Text(
            "云栖视频",
            style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold),
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}

@Composable
private fun ModeSegment(selected: String, onSelect: (String) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        SegmentItem("登录", selected == "login", Modifier.weight(1f)) { onSelect("login") }
        SegmentItem("注册", selected == "register", Modifier.weight(1f)) { onSelect("register") }
    }
}

@Composable
private fun SegmentItem(label: String, active: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (active) MaterialTheme.colorScheme.surface else Color.Transparent)
            .clickable { onClick() }
            .padding(vertical = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            label,
            style = MaterialTheme.typography.bodyMedium.copy(
                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal
            ),
            color = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun TopBar(onBack: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "返回")
        }
    }
}
