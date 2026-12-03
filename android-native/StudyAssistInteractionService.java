package com.studyquiz.ai;

import android.service.voice.VoiceInteractionService;

/**
 * Registers StudyQuiz AI as an official Android Digital Assistant so holding
 * the device's middle Home button / navigation pill from any app launches
 * the independent Hinata Live Assistant overlay.
 */
public class StudyAssistInteractionService extends VoiceInteractionService {
    @Override
    public void onReady() {
        super.onReady();
    }
}
