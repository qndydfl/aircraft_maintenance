import django.core.validators
from django.db import migrations, models

import manuals.models


class Migration(migrations.Migration):
    dependencies = [("manuals", "0039_portalhomesettings_briefing")]

    operations = [
        migrations.AddField(
            model_name="portalhomesettings",
            name="briefing_video_layout",
            field=models.CharField(
                choices=[("landscape", "가로형 (16:9)"), ("portrait", "세로형 (9:16)")],
                default="landscape",
                help_text="세로 숏폼은 세로형을 선택하세요. 이미지만 등록한 경우에는 원본 비율을 사용합니다.",
                max_length=9,
                verbose_name="영상 화면 비율",
            ),
        ),
        migrations.AlterField(
            model_name="portalhomesettings",
            name="briefing_video",
            field=models.FileField(
                blank=True,
                help_text="100MB 이하 MP4. 휴대폰 재생 호환성을 위해 H.264/AAC로 저장하는 것을 권장합니다.",
                upload_to="portal_home/briefing/",
                validators=[
                    django.core.validators.FileExtensionValidator(["mp4"]),
                    manuals.models.validate_briefing_video_size,
                ],
                verbose_name="브리핑 영상",
            ),
        ),
    ]
