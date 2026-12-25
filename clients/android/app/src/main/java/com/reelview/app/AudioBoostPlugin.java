package com.reelview.app;

import android.media.audiofx.LoudnessEnhancer;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AudioBoost")
public class AudioBoostPlugin extends Plugin {
    private static final String TAG = "AudioBoostPlugin";
    private LoudnessEnhancer enhancer = null;
    private float currentGain = 1.0f;

    private synchronized void ensureEnhancer() {
        if (enhancer == null) {
            try {
                // Audio session 0 attaches to the global output mix (covers WebView + cross-origin iframes)
                enhancer = new LoudnessEnhancer(0);
            } catch (Exception e) {
                Log.e(TAG, "Failed to initialize LoudnessEnhancer: " + e.getMessage());
                enhancer = null;
            }
        }
    }

    private synchronized void applyGainInternal(float gain) {
        try {
            if (gain <= 1.01f) {
                if (enhancer != null) {
                    enhancer.setTargetGain(0);
                    enhancer.setEnabled(false);
                }
            } else {
                ensureEnhancer();
                if (enhancer != null) {
                    // Convert linear multiplier (1.0..4.0) to millibels: 2000 * log10(gain)
                    int gainMb = (int) Math.round(2000.0 * Math.log10(gain));
                    if (gainMb > 1500) gainMb = 1500; // cap at +15 dB to protect speakers
                    enhancer.setTargetGain(gainMb);
                    enhancer.setEnabled(true);
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "applyGainInternal error: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setGain(PluginCall call) {
        float gain = call.getFloat("gain", 1.0f);
        if (gain < 1.0f) gain = 1.0f;
        if (gain > 4.0f) gain = 4.0f;
        currentGain = gain;

        applyGainInternal(currentGain);

        JSObject ret = new JSObject();
        ret.put("success", true);
        ret.put("gain", currentGain);
        call.resolve(ret);
    }

    @PluginMethod
    public void getGain(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("gain", currentGain);
        call.resolve(ret);
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // Disable session-0 boost while app is backgrounded so other apps are unaffected
        applyGainInternal(1.0f);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (currentGain > 1.01f) {
            applyGainInternal(currentGain);
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        synchronized (this) {
            try {
                if (enhancer != null) {
                    enhancer.setEnabled(false);
                    enhancer.release();
                    enhancer = null;
                }
            } catch (Exception e) {
                Log.w(TAG, "Error releasing LoudnessEnhancer: " + e.getMessage());
            }
        }
    }
}
