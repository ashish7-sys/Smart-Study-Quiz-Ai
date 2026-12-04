package com.studyquiz.ai;

import android.service.voice.VoiceInteractionService;

/**
 * Registers StudyQuiz AI as a complete, valid Android Digital Assistant
 * (VoiceInteractionService) for Android / Samsung One UI "Device assistance app".
 *
 * Paired with MyVoiceInteractionSessionService and MyRecognitionService via
 * res/xml/assist_service.xml so RoleManager / VoiceInteractionManagerService
 * accepts and retains StudyQuiz AI as the default assistant instead of
 * reverting to "None".
 */
public class MyVoiceInteractionService extends VoiceInteractionService {
    @Override
    public void onReady() {
        super.onReady();
    }

    @Override
    public void onShutdown() {
        super.onShutdown();
    }
}
