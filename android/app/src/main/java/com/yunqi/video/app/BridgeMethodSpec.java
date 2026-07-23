package com.yunqi.video.app;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 任务 18.3 + Property 4：NativeBridge 方法白名单 + 输入校验规约。
 *
 * 每个 @JavascriptInterface 方法都需要在本类中显式注册 spec，
 * 业务代码通过 {@link #validate(String, String)} 在执行前进行参数长度校验。
 */
public final class BridgeMethodSpec {

  /** 入参类型。当前只用到字符串型；后续如需要可扩展。 */
  public enum InputType { STRING_ANY, STRING_OPTIONAL, NONE }

  public final String name;
  public final InputType inputType;
  public final int maxLength;
  public final boolean sensitive;

  private BridgeMethodSpec(String name, InputType inputType, int maxLength, boolean sensitive) {
    this.name = name;
    this.inputType = inputType;
    this.maxLength = maxLength;
    this.sensitive = sensitive;
  }

  private static final Map<String, BridgeMethodSpec> REGISTRY;
  static {
    Map<String, BridgeMethodSpec> map = new LinkedHashMap<>();
    register(map, new BridgeMethodSpec("postMessage", InputType.STRING_ANY, 8 * 1024, false));
    register(map, new BridgeMethodSpec("playbackEnded", InputType.STRING_OPTIONAL, 4 * 1024, false));
    register(map, new BridgeMethodSpec("playbackProgress", InputType.STRING_OPTIONAL, 4 * 1024, false));
    register(map, new BridgeMethodSpec("reportMediaCandidate", InputType.STRING_OPTIONAL, 8 * 1024, false));
    register(map, new BridgeMethodSpec("startSystemCast", InputType.STRING_OPTIONAL, 4 * 1024, true));
    register(map, new BridgeMethodSpec("scanCastDevices", InputType.NONE, 0, true));
    register(map, new BridgeMethodSpec("castToDevice", InputType.STRING_ANY, 8 * 1024, true));
    register(map, new BridgeMethodSpec("stopCastDevice", InputType.STRING_OPTIONAL, 1 * 1024, true));
    register(map, new BridgeMethodSpec("controlCastDevice", InputType.STRING_OPTIONAL, 1 * 1024, true));
    register(map, new BridgeMethodSpec("getCastMedia", InputType.NONE, 0, false));
    register(map, new BridgeMethodSpec("getAppInfo", InputType.NONE, 0, false));
    register(map, new BridgeMethodSpec("requestUpdateCheck", InputType.STRING_OPTIONAL, 4 * 1024, false));
    register(map, new BridgeMethodSpec("openExternal", InputType.STRING_ANY, 4 * 1024, false));
    register(map, new BridgeMethodSpec("copyToClipboard", InputType.STRING_OPTIONAL, 64 * 1024, false));
    register(map, new BridgeMethodSpec("request", InputType.STRING_ANY, 256 * 1024, true));
    register(map, new BridgeMethodSpec("reportClientError", InputType.STRING_OPTIONAL, 4 * 1024, true));
    register(map, new BridgeMethodSpec("getDynamicColor", InputType.NONE, 0, false));
    REGISTRY = Collections.unmodifiableMap(map);
  }

  private static void register(Map<String, BridgeMethodSpec> map, BridgeMethodSpec spec) {
    map.put(spec.name, spec);
  }

  /** 是否允许的方法名。 */
  public static boolean isAllowed(String name) {
    return REGISTRY.containsKey(name);
  }

  /** 获取 spec；缺失返回 null。 */
  public static BridgeMethodSpec of(String name) {
    return REGISTRY.get(name);
  }

  /**
   * 校验入参。返回值：null 表示通过；非 null 字符串表示错误码。
   */
  public static String validate(String methodName, String input) {
    BridgeMethodSpec spec = REGISTRY.get(methodName);
    if (spec == null) return "BRIDGE_METHOD_DENIED";
    if (spec.inputType == InputType.NONE) return null;
    if (input == null) {
      return spec.inputType == InputType.STRING_OPTIONAL ? null : "BRIDGE_INPUT_REQUIRED";
    }
    if (input.length() > spec.maxLength) return "BRIDGE_INPUT_TOO_LARGE";
    return null;
  }

  /** 用于响应序列化：{ok:false, code, message} 的 JSON 字符串。 */
  public static String errorJson(String code, String message) {
    String esc = (message == null ? "" : message)
        .replace("\\", "\\\\")
        .replace("\"", "\\\"")
        .replace("\n", "\\n");
    return "{\"ok\":false,\"code\":\"" + code + "\",\"message\":\"" + esc + "\"}";
  }
}
