import django.core.validators
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("manuals", "0042_portalhomebriefingimage")]

    operations = [
        migrations.AddField(
            model_name="portalhomesettings",
            name="briefing_slide_interval",
            field=models.PositiveSmallIntegerField(
                default=5,
                help_text="여러 장일 때 적용됩니다. 3~60초 사이로 설정하세요.",
                validators=[
                    django.core.validators.MinValueValidator(3),
                    django.core.validators.MaxValueValidator(60),
                ],
                verbose_name="슬라이드 전환 시간(초)",
            ),
        ),
    ]
